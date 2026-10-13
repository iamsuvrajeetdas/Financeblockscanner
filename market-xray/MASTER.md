# Instrument master and F&O-stock universe

Kite's daily NSE and NFO instrument lists are Market X-Ray's dated instrument master. This file is normative for `adapters/kite/master.js`, `universe.js`, `files.js`, `instruments.js` and `build-universe.js`; `test/master.test.js` checks the field tables below against the code. The only verified source fact is the list format itself, fetched and checked on 12 Oct 2026; everything marked *reported* or *undocumented* is not.

## Purpose

- Give every Instrument a dated tick schedule, a lot size and a token from a list that was valid on the record's date.
- Seal the day's universe: every NSE equity whose tradingsymbol is the underlying of a stock future in the same day's NFO list, with its futures contracts. The live lookup, the daily-bar job and the history job read that one snapshot.
- Let the slice 1b probe read the Kite lists instead of a broker JSON master.

Commands: `npm run kite:instruments` (both lists; `-- NSE` or `-- NFO` for one) and `npm run kite:universe -- [--date YYYY-MM-DD] [--exclude A,B] [--accept-change]`. Both read and write only the gitignored `data/` folder. Nothing is ever overwritten: a different list or universe for a date already saved is a conflict.

## List files and sidecar

Each list is saved as `data/kite/instruments-<EX>-<validFor>.csv`, byte for byte as Kite sent it, with `instruments-<EX>-<validFor>.meta.json` beside it. Folders are mode 700 and files mode 600, rechecked on every save.

The sidecar holds `format` (`market-xray.kite-list-meta`), `formatVersion` 1, `exchange`, `file`, `retrievedAt`, `lastModified` (the raw header, or null), `validFor`, `validForBasis`, `rows`, `sha256`, `missingColumns`, `extraColumns`, and for a legacy file `recheck` (the retrieval that found it).

Validity date rules, in order:

1. **Last-Modified.** When the response carries an exact IMF-fixdate (`Sun, 11 Oct 2026 02:44:35 GMT`) that is no later than the retrieval plus 5 minutes, the list is valid for the IST date of that header (basis `last-modified`).
2. **Fetched after 09:00 IST.** Otherwise the list is valid for the IST date of the retrieval, but only when it was fetched at or after 09:00 IST and that date is not the first weekday of its month (basis `retrieved-after-0900`). An early fetch could otherwise stamp last month's ticks on a new month. 09:00 is proposed, not documented.
3. **Refused.** Anything else throws `snapshot_date` and writes nothing: fetch again after 09:00 IST, not on a month's first weekday.

Save statuses: `written` (no file existed), `unchanged` (same SHA-256 and a sidecar exists), `meta-added` (same SHA-256, no sidecar: a legacy file gets a sidecar whose `retrievedAt` is the file's modification time, `lastModified` null and basis `file-name`) and `conflict` (a different SHA-256; nothing is written).

Reading a day checks both lists. A sidecar must name the file's date and match its SHA-256, else `<file> changed since download`. A legacy file without a sidecar must have been saved on its name date at or after 09:00 IST. A list with any file-level problem is refused whole.

## Column mapping

Kite documents twelve columns. `last_price` and `strike` are ignored. A list's file-level problems refuse it: a missing column, a segment/type pair outside the allowed set (NSE: `NSE/EQ`, `INDICES/EQ`; NFO: `NFO-FUT/FUT`, `NFO-OPT/CE`, `NFO-OPT/PE`), a row for another exchange, a repeated `instrument_token` or tradingsymbol, a cell-count error, or no kept rows. Index rows and options are counted and skipped. A kept row that fails a check is rejected with its line and code and the rest of the list still loads.

| Kite column | Equity row (`NSE/EQ`) | Futures row (`NFO-FUT/FUT`) | Check |
|---|---|---|---|
| `instrument_token` | `instrumentToken` | `instrumentToken` | positive integer, no leading zeros (`bad_token`); unique in the list |
| `exchange_token` | `exchangeToken` | `exchangeToken` | as above (`bad_token`) |
| `tradingsymbol` | the symbol | the contract | 1–40 of A–Z, 0–9, `&`, `-` (`bad_symbol`); unique in the list |
| `name` | company name, or null | the underlying | a futures row needs it (`missing_field`) |
| `expiry` | must be empty (`unexpected_expiry`) | real date (`bad_date`) | the contract must equal name + YY + MON + `FUT` (`underlying_mismatch`) |
| `tick_size` | tick in rupees | tick in rupees | exact positive decimal (`bad_price`); rupees is undocumented |
| `lot_size` | lot (1) | lot in shares | positive integer (`bad_quantity`) |
| `instrument_type`, `segment` | `EQ`, `NSE` | `FUT`, `NFO-FUT` | the allowed pairs above |
| `exchange` | `NSE` | `NFO` | must be the list's exchange |

Equities get series `EQ` (assumed: the list has no series column) and futures get `FUTSTK`, a Market X-Ray label. Instruments are built with id `nse-eq-<symbol>` or `nse-fut-<contract>`, provenance `observed`, `availableAt` the later of the day's two retrievals, and `sourceRef.file` naming the list, plus `(month rule from YYYY-MM-01)` when the schedule starts before the list date.

## Month rule

NSE reportedly reviews tick sizes monthly, effective from a month's first trading day. Broker lists carry only the current tick, so a list's tick is applied to its whole calendar month and never across a month boundary:

- An Instrument on date D reads the latest list of D's month dated on or before D, else the earliest list of that month. A month with no list throws `snapshot_date`.
- Its tick schedule walks back month by month while each month has a list holding the instrument, one entry per month from its first day, with repeated ticks merged. There is no bridging over a month without a list.
- Within one month every list must give the same tick. A change inside a month is refused for that instrument only (`snapshot_date`), never smoothed.
- A futures contract read after its expiry throws `snapshot_date`.

Evidence: HINDALCO's 2026 Kite day candles have prices off the ₹0.10 grid in January to April, July, August and October, and none in May, June and September. The tick therefore moved between ₹0.05 and ₹0.10 four times (May, July, September, October), each time on a month's first trading day: off-grid prices appear on 30 Apr and 31 Aug, the last sessions before a ₹0.10 month, and again on 1 Jul and 1 Oct, the first sessions after one. This is inferred from adjusted candles, not read from a tick-size source.

## Universe rule

Rule `fno-stock-futures-1`. For each futures underlying (the NFO `name` of a stock future), in code-unit order:

1. in `INDEX_UNDERLYINGS` (`BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `NIFTY`, `NIFTYFPI`, `NIFTYNXT50`, `SENSEX`): excluded `index_future`;
2. its NSE equity row was rejected: `equity_row_rejected`;
3. no NSE equity row has that exact tradingsymbol: `no_equity_row`;
4. any of its futures rows was rejected: `future_row_rejected`;
5. named in `--exclude`: `config_exclude`;
6. otherwise a member, with every live contract sorted by expiry; the first is the near month.

The join is exact; there is no include option. An empty universe is refused (`bad_enum`), and so is a rebuild whose added plus removed members exceed 10% of the previous snapshot's, unless `--accept-change` is given. The index list is maintained by hand.

A snapshot is sealed by `contentHash`, the SHA-256 of its canonical JSON: format, version, id, rule, date, config, the two list SHA-256s, counts, excluded, rejected and members. Retrieval times, `builtAt`, `availableAt` and assumptions are outside it, so a rebuild from identical lists reads `unchanged` (or `metadata-updated` when only retrieval metadata changed); different content for a saved date is refused (`duplicate_key`).

### Universe snapshot fields

| Field | Rule |
|---|---|
| `format` | `market-xray.universe` |
| `formatVersion` | 1 |
| `id` | `universe-<date>` |
| `rule` | `fno-stock-futures-1` |
| `date` | the lists' validity date; the snapshot is used only on this IST date |
| `availableAt` | the later of the two list retrievals |
| `builtAt` | when the snapshot was built; not before `availableAt` |
| `config` | `{exclude}`: sorted, unique symbols excluded by the operator |
| `sources` | the NSE list, then the NFO list |
| `counts` | the count fields below |
| `excluded` | `{underlying, reason}` sorted by underlying |
| `rejected` | `{exchange, line, code, field}` for each rejected list row |
| `assumptions` | fixed assumptions, one validity line per list, and any future whose tick differs from its stock |
| `members` | sorted by symbol in code-unit order, unique |
| `contentHash` | SHA-256 of the canonical content, 64 lowercase hex digits |

### Source fields

| Field | Rule |
|---|---|
| `exchange` | `NSE` or `NFO`, in that order |
| `file` | the list file name |
| `sha256` | SHA-256 of the list text |
| `rows` | data rows in the list |
| `validFor` | equals the snapshot `date` |
| `validForBasis` | `last-modified`, `retrieved-after-0900` or `file-name` |
| `retrievedAt` | retrieval instant (a legacy file's modification time) |
| `lastModified` | the raw Last-Modified header, or null |

### Count fields

| Field | Rule |
|---|---|
| `nseRows` | data rows in the NSE list |
| `equityRows` | NSE/EQ rows kept after checks |
| `indexRowsSkipped` | INDICES/EQ rows counted and skipped |
| `nfoRows` | data rows in the NFO list |
| `futureRows` | NFO-FUT/FUT rows kept after checks |
| `optionRowsSkipped` | NFO-OPT CE and PE rows counted and skipped |
| `rejectedRows` | kept-pair rows rejected in both lists |
| `futureUnderlyings` | distinct futures underlyings, including ones whose rows were all rejected |
| `indexExcluded` | underlyings excluded as `index_future` |
| `noEquityRow` | underlyings excluded as `no_equity_row` |
| `rowRejectedExcluded` | underlyings excluded as `equity_row_rejected` or `future_row_rejected` |
| `configExcluded` | underlyings excluded as `config_exclude` |
| `members` | equals the number of members |

### Member fields

| Field | Rule |
|---|---|
| `symbol` | the NSE tradingsymbol, equal to `equity.tradingsymbol` and to its futures' name |
| `name` | the NSE row's name, or null |
| `series` | `EQ` (assumed) |
| `equity` | the equity fields below |
| `futures` | one or more contracts, expiries strictly ascending, none expired before `date` |
| `nearMonth` | the first future's tradingsymbol |

### Equity fields

| Field | Rule |
|---|---|
| `id` | `nse-eq-<symbol>` |
| `tradingsymbol` | the NSE tradingsymbol |
| `instrumentToken` | positive safe integer, unique in the snapshot; valid only on `date` |
| `exchangeToken` | positive safe integer |
| `tick` | decimal text in rupees, as listed |
| `lotSize` | positive integer |
| `line` | physical line in the NSE list |

### Future fields

| Field | Rule |
|---|---|
| `id` | `nse-fut-<tradingsymbol>` |
| `tradingsymbol` | starts with the member symbol: name + YY + MON + `FUT` |
| `instrumentToken` | positive safe integer, unique in the snapshot; valid only on `date` |
| `exchangeToken` | positive safe integer |
| `expiry` | real date, not before `date` |
| `tick` | decimal text in rupees, as listed |
| `lotSize` | positive integer, in shares |
| `line` | physical line in the NFO list |

## Token use

Instrument tokens are valid only on their list's date: `assertUniverseFor`, `tokenIndex` and `universeInstruments` refuse a snapshot on any other IST date (`snapshot_date`). Exchanges reuse derivative tokens after expiry, so a futures token from an old list can name a different contract today. `universeInstruments` also refuses a member whose list token differs from the snapshot's. One WebSocket connection takes at most 3,000 instruments (Kite); the universe's equity tokens fit easily.

## Storage

The universe is mirrored into the `universe_snapshots` table (`storage/migrations/001_init.sql`) by `npm run bars:fetch`, one row per date. Zerodha's docs recommend storing the daily instrument list. That recommendation does not extend to quotes, depth or candles, whose storage needs Zerodha's permission (SPEC.md §11).

## Real lists of 12 Oct 2026

| Measure | Value |
|---|---|
| NSE list rows | 10,360 (10,224 NSE/EQ kept, 136 INDICES/EQ skipped) |
| NFO list rows | 37,386 (653 NFO-FUT/FUT kept, 36,733 options skipped) |
| Rejected rows | 0 |
| Futures underlyings | 219 |
| Excluded | 6 `index_future`: BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTY, NIFTYFPI, NIFTYNXT50 |
| Members | 213, near month 2026-10-27 for all |
| Member ticks | 0.01 × 34, 0.05 × 67, 0.1 × 91, 0.5 × 9, 1 × 8, 5 × 4 |
| Fewer than 3 contracts | IEX (2), IREDA (2), BAJAJHLDNG (1) |
| Tokens | 213 equity WebSocket tokens; 426 quote keys (equity + near month); 848 tokens in all |
| Futures ticks | equal to their stock's tick for every member |
