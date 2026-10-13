# Market X-Ray — Slice 4: read-only live Kite lookup

12 October 2026 · Merged design for the fourth slice. Read-only, local only, nothing stored: live quotes and books stay in memory while `npm run live` runs. No orders, no dependencies, Node 22 built-ins only. Where this plan and `SPEC.md` differ, `SPEC.md` wins for signatures (§1 rows SESS, TICK, LIVE, STREAM and SERVE; §16).

## Context

Slices 1–2 built the evidence contract and a demo screen on synthetic fixtures. The contract already has the words for live data (`Live`, `Stale · as of`, `Partial coverage`) but no observed source. Kite Connect is now on the Connect plan, so its WebSocket and REST `/quote` can feed `Quote`, `LiquiditySnapshot` and `InstrumentContext` records for the 213-stock F&O universe that MASTER seals each day.

Two facts shape the design. First, NSE's session is no longer one 09:15–15:30 block for these stocks: a Closing Auction Session (CAS) reportedly started on 3 Aug 2026 for stocks with derivatives, and pre-open auction books can legitimately cross. Second, there is no verified 2026 holiday list, so the code cannot know from the calendar alone whether today trades.

## Goal

Type a ticker on `http://127.0.0.1:4175/ui/live.html` and see its current price, its visible order book and its near-month futures context, each with an honest status: `Live` only for a quote or a continuous-trading book that is fresh; `Live · <phase>` in an auction or the post-close session; `As of <time>` when the day is not confirmed; `Market closed · as of <time>` after hours; and `Unavailable · failed the record check` with the failing `{kind, field, code}` when Kite sends something the contract refuses. Real past comparisons from the store (slice 3) appear under the same lookup.

## Modules

| Module | Package | Role |
|---|---|---|
| `src/session.js` | LIVECORE | Session phases by date, instrument class and observed day status; the day-status rule. Browser-portable, no clock. |
| `src/time.js` `formatIstInstant` | LIVECORE | Epoch ms to `YYYY-MM-DDTHH:MM:SS[.mmm]+05:30`, round-tripping through `parseInstant`. |
| `adapters/kite/ticker.js` | LIVECORE | Strict parser for WebSocket binary messages (DataView only). |
| `adapters/kite/live-codes.js` | LIVECORE | `LIVE_CODES`: every adapter code with one sentence. |
| `adapters/kite/live-map.js` | LIVECORE | Packets and REST entries to record inputs; `buildLiveRecord`; `liveUnavailable`. |
| `adapters/kite/rest-quote.js` | LIVERUN | REST `/quote` client: at most 500 keys, one request per 1.1 s. |
| `adapters/kite/stream.js` | LIVERUN | One read-only WebSocket in full mode with heartbeat watch, capped backoff and resubscription. |
| `adapters/kite/live-store.js` | LIVERUN | In-memory latest packet per token, 1 s coalesced build cycle with a 50 ms budget, exclusions. |
| `adapters/kite/live-server.js`, `live.js` | LIVERUN | 127.0.0.1:4175 server (JSON and event stream) and `npm run live`. |
| `ui/sections.js`, `ui/live.html`, `ui/live-*.js`, `ui/live.css` | LIVEUI | The lookup page, built from the same section builders as the slice 2 detail. |

## Session phases (`src/session.js`)

All times IST, half-open `[start, end)`. Gaps between windows are `closed`. The timings are **reported** (PROBE_1B.md item 1 and the NSE circulars it cites; futures pre-open from 8 Dec 2025 is also reported), not read from NSE, and stay **proposed** until the market-hours checklist below confirms them.

| Model | Applies to | pre_open | continuous | closing_auction | post_close |
|---|---|---|---|---|---|
| `nse-eq-cas` | EQ, `casEligible`, on or after `CAS_START_DATE` (2026-08-03) | 09:00–09:15 | 09:15–15:15 | 15:15–15:35 | 15:50–16:00 |
| `nse-eq-regular` | EQ, other stocks, on or after 2026-08-03 | 09:00–09:15 | 09:15–15:30 | — | 15:50–16:00 |
| `nse-eq-regular` | EQ before 2026-08-03 | 09:00–09:15 | 09:15–15:30 | — | 15:40–16:00 |
| `nse-fut` | FUT | 09:00–09:15 from `FUT_PRE_OPEN_START_DATE` (2025-12-08) | 09:15–15:40 from 2026-08-03, else 09:15–15:30 | — | — |
| `weekend` | Saturday or Sunday | — | — | — | — |

Every universe stock has stock futures, so the live adapter always passes `{segment: 'EQ', casEligible: true}`. `sessionPhaseAt(market, ms, dayStatus)`:

- `dayStatus` `closed` → `{phase: 'closed', model: 'closed-day'}`;
- `dayStatus` `unknown` → `{phase: 'unknown', model: 'unknown-day'}`;
- `dayStatus` `session` on a weekend → `{phase: 'unknown', model: 'special-session'}` (Muhurat on Sun 8 Nov 2026; weekend sessions are not modelled);
- otherwise the window containing `ms`, or `closed`.

The phase is set by the adapter at the **book's exchange time**, never from the wall clock. A `Quote` carries no phase.

## Day status (`classifyDay`)

There is no shipped holiday file (decision D34). The live store counts, among the watched stocks, those whose latest last-trade time falls on today's IST date:

1. a date listed in `closedDates` is `closed`;
2. `tradedCount × 1000 ≥ watchedCount × SESSION_TRADED_PERMILLE` (500, so half) is `session`, on any day of the week;
3. a weekend without such trades is `closed`;
4. a weekday without such trades is `unknown`.

Consequences: a weekday holiday reads `As of <time>`, never `Live` and never `Market closed`; on a normal morning the books read `As of` from 09:00 until the pre-open match (about 09:08) prints trades for half the universe; a Muhurat session reads `unknown`, so its books may cross without a `crossed_book` refusal.

## Statuses

| Phase of a current observed book | Status |
|---|---|
| `continuous`, or no phase (slice 1 fixtures) | `Live` |
| `pre_open`, `closing_auction`, `post_close` | `Live · pre-open auction`, `Live · closing auction`, `Live · post-close session` |
| `unknown` | `As of <time>` |
| `closed` | stale with reason `market_closed`: `Market closed · as of <time>`, whatever its age |

A quote reads `Live` while fresh. Any stale record reads `Stale · as of <time>`. Every `Live` status on the page has a sibling `Not updated since <time>` that CSS reveals after 3 s without a new event (no timers), so a stalled feed never keeps reading Live. A crossed or locked book (best bid at or above best ask) is refused with `crossed_book` unless its phase is `pre_open`, `closing_auction` or `unknown`, or it has no phase.

## WebSocket packet layout (`adapters/kite/ticker.js`)

A binary message is either 1 byte (heartbeat) or a big-endian `uint16` packet count followed, per packet, by a `uint16` length and that many bytes. 0 bytes is `frame_short`; a count or length that runs past the end is `frame_truncated`; bytes left over are `frame_trailing`. The parser accepts an `ArrayBuffer` (the stream sets `binaryType = 'arraybuffer'`) or a `Uint8Array` with any `byteOffset`, and returns frozen objects.

All values are big-endian unsigned 32-bit integers unless marked; prices are paise for NSE and NFO; times are epoch seconds. `token` is bytes 0–4 and `segment = token & 0xff` (1 NSE, 2 NFO, 9 indices; `SEGMENT_CODES`).

| Length | Mode | Fields (byte offset) |
|---|---|---|
| 8 | `ltp` | lastPrice 4 |
| 28 | index `quote` | lastPrice 4, high 8, low 12, open 16, close 20, change 24 (signed int32) |
| 32 | index `full` | as 28, plus exchangeTime 28 |
| 44 | `quote` | lastPrice 4, lastQuantity 8, averagePrice 12, volume 16, buyQuantity 20, sellQuantity 24, open 28, high 32, low 36, close 40 |
| 184 | `full` | as 44, plus lastTradeTime 44, oi 48, oiDayHigh 52, oiDayLow 56, exchangeTime 60; buy[i] at 64 + 12i and sell[i] at 124 + 12i for i = 0..4, each quantity (u32), price (u32), orders (u16) and 2 padding bytes that are never read |

Any other length is `packet_length`. An index length (28, 32) on a tradable segment, or a tradable length (44, 184) on segment 9, is `packet_segment_mismatch`. Nothing is padded or guessed.

## Price and time rules (`adapters/kite/live-map.js`)

- **WebSocket prices** are exact: `paiseToPrice(p)` returns `{minor: p, scale: 2}` for a safe integer above 0, else `bad_price`.
- **REST prices** are floats: `floatToPaise(value, tick)` takes `raw = value × 100` and `p = round(raw)`, and accepts only a finite value above 0 with `|raw − p| ≤ min(1% of the tick in paise, 0.5)`, else `bad_price`. The tick is the one in force on the price's own date. Grid alignment is left to the constructor (`tick_misaligned`), so a whole-paise off-grid price is refused there, never snapped.
- **Kite times**: `'YYYY-MM-DD HH:MM:SS'` is IST and gains `+05:30`; a `+0530` suffix becomes `+05:30`; anything else is `bad_timestamp`. WebSocket times are epoch seconds × 1000.
- **Exchange and receive time.** A book's exchange time is bytes 60–64 of a full packet, or REST `timestamp`; 0 or missing is `no_exchange_time`. A quote's time is its last-trade time (bytes 44–48 or REST `last_trade_time`); 0 or null is `no_trade_time`. The receive time is read from the local clock as the first statement of the message handler (LIVERUN). A time after the receive time is `exchange_after_receive`; equal is accepted. Neither time is ever adjusted.
- **Depth.** Five levels per side are expected (`BOOK_LEVELS`), `truncated` is false, and `observed` counts the filled levels. A level with quantity 0 is empty and dropped; an empty level before a filled one is `depth_gap`; a quantity at price 0 is `priceless_level`; `orderCount` is kept only when orders ≥ 1.
- **Not loaded:** the packet `close` (previous close), `averagePrice`/`average_price`, REST `indicative_close_price`, `total_imbalance_qty` and `ohlc`.
- **Futures** (REST NFO `/quote`, every 60 s): volume and open interest are declared `shares` (`DECLARED_FUTURES_UNITS`, inferred from lot multiples on 12 Oct 2026, undocumented by Kite) and must each be a whole number of lots, else `unit_contradiction`; non-integers are `bad_quantity`. `observedAt` is the REST `timestamp`. After the contract's expiry the record reads `Unavailable · contract expired`.
- **Records.** Ids are `kite:quote:<SYM>:<receiveMs>`, `kite:depth:<SYM>:<receiveMs>` and `kite:futures:<TRADINGSYMBOL>:<receiveMs>`; sourceIds `kite:ws` and `kite:rest-quote`; provenance `observed`. `buildLiveRecord` runs the constructor and turns a `ContractError` into `{ok: false, kind, code, field, message}`. `liveUnavailable` replaces a refused slot with `Unavailable · no data for this stock` (`no_trade_time`, `rest_key_missing`, built with the live registry) or `Unavailable · failed the record check` (anything else).

## Auction indicative rule

In `pre_open` or `closing_auction` (the stock's phase at receive time), the last price can move on an indicative equilibrium price before any trade. A new `Quote` is built only when `lastTradeTime` advances past the kept Quote's exchange time; a price change without a new trade keeps the old Quote and counts `indicative_price_ignored`. An auction's indicative price never becomes Now. Books in an auction phase are shown as observed (`Live · pre-open auction`), crossing allowed.

## Budget and stream constants (LIVERUN)

| Constant | Value |
|---|---|
| `STREAM_LIMITS` | `maxTokens` 3,000, `subscribeChunk` 500, `dataTimeoutMs` 5,000, `checkEveryMs` 1,000, `connectTimeoutMs` 10,000, `backoffFirstMs` 2,000, `backoffMaxMs` 60,000, `maxAttempts` 300, `sessionCheckAfter` 3 |
| Backoff | `min(2,000 × 2^(n−1), 60,000)` ms: 2, 4, 8, 16, 32, 60, 60 s; reset by the first binary frame |
| Session | stops at the 06:00 IST token expiry (`session_expired`); after 3 failed opens a 403 from `checkSession` also stops it |
| `QUOTE_LIMITS` | `maxKeys` 500, `minIntervalMs` 1,100, `after429Ms` 2,000 |
| `BUILD` | `cycleMs` 1,000, `budgetMs` 50, `logEveryMs` 60,000, `futuresPollMs` 60,000, `restFallbackMs` 5,000, `restFallbackAfterMs` 10,000 |
| Build order | dirty stocks round-robin from a cursor kept between cycles; the rest count as `budget_deferred` |
| `SSE` | `intervalMs` 1,000, `retryMs` 2,000, `maxClients` 8 |
| `HISTORY_CACHE_MS` | 300,000 |
| Server | `LIVE_HOST` 127.0.0.1, `LIVE_PORT` 4175 |

The stream sends only `subscribe` and `mode` (`full`) messages. Text messages: `error` sets a sanitised `lastError` (key and token replaced by `***`), `message` sets `lastNotice`, `order` postbacks are ignored and counted. The live store refuses a token outside the universe (`unknown_token`), a segment other than NSE cash (`unsupported_segment`), an older exchange time (`out_of_order`), a phase-less built snapshot (`no_session_phase`), and builds nothing once the universe is not for today's IST date (`universe_outdated`).

## Payload schema (`livePayload`, copied from the LIVERUN spec)

```text
{
  v: 1,
  asOf: formatIstInstant(now),
  registry: { mode: 'live', connections: { …observed ids } },
  policy: { maxDepthAgeMs, maxQuoteAgeMs, maxFuturesAgeMs, maxVolumeContextAgeMs, latestSessionDate?, latestFinalBarDate? },
  feed: { state, since, attempt, nextRetryAt, lastMessageAt, lastError, restOnly, session: { expiresAt, expired }, clockSkewMs, dayStatus },
  universe: { date, stocks, withQuote, withBook, withFutures, excluded: [{ symbol, kind, code, field }] },
  stock: null | { symbol, records: [JSON records], checks: [...], history: ComparisonResult JSON | Unavailable JSON }
}
```

- Strings are capped at 80 characters and stripped of unsafe characters. The payload never contains a key or token.
- `records` are `[Quote | Unavailable, LiquiditySnapshot | Unavailable, InstrumentContext | Unavailable]`; the page revives each with `reviveRecord` and refuses a synthetic record, a fixture registry or another stock's record.
- `history` comes from the store through an injected provider, cached per symbol for 300 s. With no result it is `{kind: 'Unavailable', missingKind: 'HistoricalMatchSet', record: null, reasonCode: 'not_loaded' | 'not_connected', provenance: 'observed'}`; with a store, `policy` gains `latestSessionDate` and `latestFinalBarDate`.
- Routes: `/api/status`, `/api/universe` (`{v, asOf, date, symbols, feed}`), `/api/stock?symbol=`, `/api/events?symbol=` (event stream: `retry: 2000`, then `event: stock` every second). Only GET; Host and Origin must be 127.0.0.1 or localhost on the port; `/api/*` needs `Sec-Fetch-Site` absent, `same-origin` or `none`.

## Adapter codes (`LIVE_CODES`)

| Code | Meaning |
|---|---|
| `frame_short` | A WebSocket message is empty, so it holds neither a heartbeat nor a packet count. |
| `frame_truncated` | A WebSocket message ends before the packets its header announces. |
| `frame_trailing` | A WebSocket message has bytes left over after the packets its header announces. |
| `packet_length` | A packet length is none of the documented 8, 28, 32, 44 or 184 bytes. |
| `packet_segment_mismatch` | A packet length does not fit its segment, because index lengths are only for indices and tradable lengths never are. |
| `unsupported_segment` | A token belongs to a segment other than NSE cash and NFO. |
| `unknown_token` | A token is not in the day's watched universe. |
| `out_of_order` | A packet carries an exchange time older than the one already kept for its token. |
| `not_full_mode` | A packet is not an NSE cash packet in full mode, so it has no depth, last-trade time or exchange time. |
| `no_exchange_time` | An order book has no exchange time, and a missing time is never guessed. |
| `no_trade_time` | A quote has no last-trade time, so it cannot become a Now price. |
| `exchange_after_receive` | An exchange or trade time is later than the time the data arrived, and neither time is ever adjusted. |
| `depth_gap` | An empty depth level sits before a filled one. |
| `priceless_level` | A depth level has a quantity but no price. |
| `unit_contradiction` | A futures quantity declared in shares is not a whole number of lots. |
| `bad_rest_value` | A REST quote field is missing or has the wrong type. |
| `rest_key_missing` | A requested instrument key is missing from the REST quote response. |
| `budget_deferred` | A stock was left for the next build cycle because this cycle used up its time budget. |
| `session_expired` | The Kite session has expired, as every access token does at 06:00 IST. |
| `too_many_instruments` | More instruments were requested than one Kite WebSocket connection allows. |
| `not_in_universe` | A symbol is not in the day's watched universe. |
| `no_session_phase` | An observed order book has no session phase. |
| `indicative_price_ignored` | An auction price changed without a new trade, so it did not become the Now price. |
| `universe_outdated` | The watched universe is not for today's IST date. |

A record that fails its constructor keeps the `ContractError` code (for example `tick_misaligned`, `crossed_book`), and the lookup shows `{kind, field, code}` under `Unavailable · failed the record check`.

## Tests (LIVECORE)

- `test/session.test.js`: SESS-1 to SESS-6 (phases, windows, day status, inputs, portability), TIME-7 (`formatIstInstant`).
- `test/ticker.test.js`: TICK-1 to TICK-7 (framing, layout, big-endian unsigned, segments, purity).
- `test/live-map.test.js`: LIVE-1 to LIVE-9 (quote and book inputs, times, depth, REST floats, futures units, revival, the after-hours shape, code coverage).
- `test/_support/kite-packets.js` builds synthetic packets and REST entries byte by byte; real 12 Oct values are never used.

Tests that build a `LiquiditySnapshot` with `sessionPhase`, or need `failed_validation` or the market-closed wording, skip until INTEGRATE applies SE-1, SE-2, SE-4 and SE-5 (decision D02); after integration they must run with 0 skipped.

## After-hours checks (12 Oct 2026, read-only and real)

1. `npm run live -- --once --symbols HINDALCO,M&M`: REST mapping of 426 keys; books in phase `closed` read `Market closed · as of 17:32:44`-style statuses; every futures volume and OI a whole number of lots; clock skew under 2 s; exclusions listed by code.
2. `npm run live -- --no-stream`, then open `http://127.0.0.1:4175/ui/live.html`: CSP and same-origin requests only (DevTools); Market closed or Stale statuses; the stale hint appears.
3. `npm run live` with the stream on: WebSocket handshake and heartbeat interval (must stay under 5 s); whether a snapshot arrives on subscribe after hours; toggle Wi-Fi to watch backoff and resubscription.

## Market-hours checklist (13 Oct 2026)

- 09:00–09:15: pre-open books cross (accepted); any `priceless_level`; `indicative_price_ignored` counts; the day status turns to `session` after the pre-open match.
- 09:15–15:15: crossed-book rate 0; `exchange_after_receive` rate and the receive-minus-exchange distribution (truncate or round); packets per second and the maximum build time against the 50 ms budget; off-grid prices.
- 15:15–15:35: what the depth holds during the closing auction; auction trade timing; REST `indicative_close_price` observed but not loaded.
- 15:35–15:50: no trades. 15:50–16:00: post-close trades. Futures trade until 15:40.
- `uint32` volumes for IDEA and YESBANK, socket against REST.
- Live statuses by phase in the lookup.
- Calendar events: the 28 Oct list after the 27 Oct expiry (OCT contracts gone, near month NOV, no reused token); 2 Nov, the first month-start tick change; Sunday 8 Nov Muhurat (`dayStatus` session on a weekend, phase `unknown`, never Market closed or `crossed_book`).

If Kite rounds whole seconds up and more than 1% of books are refused as `exchange_after_receive`, a SPEC decision is needed; times are never adjusted.

## Critique amendments

Accepted or adapted from the live design review (COMMON.md decisions D34–D45):

| Decision | Critique | Change |
|---|---|---|
| D34 | Live critic 1, adapted | Phases use an observed-trading day status instead of a shipped 2026 holiday file. Unknown days read `As of <time>`, never Live or Market closed, and may cross. |
| D35 | Live critic 2 | Closing-auction volume buckets are removed from this build; volume buckets keep regular continuous trading, and a TODO covers full-session availability. |
| D36 | Live critic 3 | A book in phase `closed` is stale with reason `market_closed` (`Market closed · as of <time>`); an observed snapshot must carry a phase (`no_session_phase`); no `STATUS.marketClosed`. |
| D37 | Live critic 4 | In an auction phase a Quote is rebuilt only on a new trade (`indicative_price_ignored`). |
| D38 | Live critic 5 | Live loads the current and the previous month's lists (month tick rule), so a quote last traded in the previous month validates. |
| D39 | Live critic 6 | The lookup reuses the slice 2 section builders through `ui/sections.js` (UI-42 proves identical output). |
| D40 | Live critic 7 | Every Live status has a CSS-revealed `Not updated since <time>` sibling, with no timers. |
| D41 | Live critic 8 | `/api/*` requires `Sec-Fetch-Site` absent, same-origin or none; `binaryType` is `arraybuffer`; a test covers the 06:00 expiry. |
| D42 | Live critic 9, adapted | Supabase guidance is rewritten; live reads lists through MASTER's `files.js`. |
| D43 | Live critic 10 | `paiseToPrice` returns `{minor: paise, scale: 2}`; build cycles are round-robin. |
| D44 | — | Real history reaches the lookup through an injected provider and the same history renderer as the demo detail. |
| D45 | — | Futures context comes from REST NFO quotes every 60 s, in declared shares that must be whole lots (source `futures-quotes`). |
