# Package LIVECORE: Session phases, Kite WebSocket parser and live record mappers

Depends on: nothing

## Files owned (write only these)
- market-xray/src/session.js
- market-xray/src/time.js
- market-xray/adapters/kite/ticker.js
- market-xray/adapters/kite/live-codes.js
- market-xray/adapters/kite/live-map.js
- market-xray/PLAN_SLICE4.md
- market-xray/test/session.test.js
- market-xray/test/ticker.test.js
- market-xray/test/live-map.test.js
- market-xray/test/_support/kite-packets.js

## Spec
PURPOSE
The pure core of the slice 4 live adapter:
- NSE session phases by date, instrument class and observed day status;
- an IST instant formatter;
- a strict parser for Kite WebSocket binary frames;
- mappers from parsed packets and REST /quote entries to record inputs and records.
Nothing is stored. Edit only filesOwned. evidence.js and display.js gain sessionPhase support at integration (INTEGRATE).

RUN TESTS (from market-xray/)
TZ=UTC node --test test/session.test.js test/ticker.test.js test/live-map.test.js
Repeat with TZ=America/New_York and TZ=America/St_Johns.
Tests that build a LiquiditySnapshot record with sessionPhase use { skip: !RECORD_FIELDS.LiquiditySnapshot.optional.includes('sessionPhase') && 'needs INTEGRATE shared edits' }.

1. src/time.js (add only; keep everything else)
export function formatIstInstant(ms)
- ms must be a non-negative safe integer, else ContractError bad_timestamp (kind 'Time', field 'ms').
- Returns 'YYYY-MM-DDTHH:MM:SS[.mmm]+05:30', with milliseconds only when non-zero.
- Must round-trip through parseInstant.

2. src/session.js (PORT rule: no regex literals, no clock; use Date.UTC and getUTCDay only)
Constants:
- SESSION_PHASES = ['pre_open','continuous','closing_auction','post_close','closed','unknown']
- AUCTION_PHASES = ['pre_open','closing_auction']
- DAY_STATUSES = ['session','closed','unknown']
- CAS_START_DATE = '2026-08-03'
- FUT_PRE_OPEN_START_DATE = '2025-12-08'
- SESSION_TRADED_PERMILLE = 500

sessionWindows({segment:'EQ'|'FUT', casEligible:boolean}, date) -> {model, windows:[{phase, start, end}]}
start and end are epoch ms, half-open, and ascending. These timings are reported, not read from NSE, and stay proposed until checked in market hours.
- EQ, casEligible, on or after CAS_START_DATE (model 'nse-eq-cas'): pre_open 09:00-09:15, continuous 09:15-15:15, closing_auction 15:15-15:35, post_close 15:50-16:00.
- EQ, other stocks, on or after CAS_START_DATE (model 'nse-eq-regular'): pre_open 09:00-09:15, continuous 09:15-15:30, post_close 15:50-16:00.
- EQ before CAS_START_DATE (model 'nse-eq-regular'): pre_open 09:00-09:15, continuous 09:15-15:30, post_close 15:40-16:00.
- FUT (model 'nse-fut'): pre_open 09:00-09:15 on or after 2025-12-08; continuous 09:15-15:40 on or after CAS_START_DATE, else 09:15-15:30.
- Saturday or Sunday: {model:'weekend', windows:[]}.

sessionPhaseAt(market, ms, dayStatus) -> {phase, model}
- dayStatus 'closed' -> {phase:'closed', model:'closed-day'}.
- dayStatus 'unknown' -> {phase:'unknown', model:'unknown-day'}.
- dayStatus 'session' on a weekend date -> {phase:'unknown', model:'special-session'}.
- Otherwise the phase of the window containing ms, or 'closed' when none does.

classifyDay({date, tradedCount, watchedCount, closedDates = []}) -> 'session' | 'closed' | 'unknown'
- date in closedDates -> closed.
- tradedCount * 1000 >= watchedCount * 500 -> session.
- A weekend date -> closed.
- Otherwise unknown.

Errors:
- segment outside EQ and FUT -> bad_enum.
- casEligible not a boolean -> bad_type.
- a bad date -> bad_date.
- ms not a non-negative safe integer -> bad_timestamp.
- dayStatus outside DAY_STATUSES -> bad_enum.
- watchedCount below 1, or tradedCount outside 0..watchedCount -> bad_quantity.

3. adapters/kite/ticker.js (pure, DataView only)
- PACKET_LENGTHS = {ltp:8, indexQuote:28, indexFull:32, quote:44, full:184}
- SEGMENT_CODES = {nse:1, nfo:2, cds:3, bse:4, bfo:5, bcd:6, mcx:7, mcxsx:8, indices:9, nco:12}
- class TickerError extends Error, with a .code from LIVE_CODES.

splitFrame(ArrayBuffer | Uint8Array) -> {heartbeat, packets: Uint8Array[]}
- 1 byte -> heartbeat.
- 0 bytes -> frame_short.
- count = getUint16(0); each packet is a 2-byte length followed by its bytes.
- A packet past the end -> frame_truncated.
- Bytes left over -> frame_trailing.
- Count 0 -> no packets.
- Handles a non-zero byteOffset.

parsePacket(bytes) -> a frozen object of big-endian unsigned values (index change is getInt32).
All packets: token = u32@0, segment = token & 0xff, mode, index.
- ltp (8 bytes): lastPrice@4.
- index packets (28 or 32 bytes): lastPrice@4, high@8, low@12, open@16, close@20, change@24 (signed); the full index packet adds exchangeTime@28.
- quote (44 bytes): lastPrice@4, lastQuantity@8, averagePrice@12, volume@16, buyQuantity@20, sellQuantity@24, open@28, high@32, low@36, close@40.
- full (184 bytes) adds: lastTradeTime@44, oi@48, oiDayHigh@52, oiDayLow@56, exchangeTime@60; buy[i] at 64+12i and sell[i] at 124+12i for i = 0..4, each {quantity: u32, price: u32, orders: u16}.
Errors:
- any other length -> packet_length;
- an index length on a tradable segment, or a tradable length on segment 9 -> packet_segment_mismatch.

4. adapters/kite/live-codes.js
LIVE_CODES, frozen code -> meaning:
- frame_short, frame_truncated, frame_trailing, packet_length, packet_segment_mismatch
- unsupported_segment (a token outside NSE cash and NFO)
- unknown_token, out_of_order
- not_full_mode, no_exchange_time, no_trade_time, exchange_after_receive
- depth_gap, priceless_level
- unit_contradiction (a futures quantity declared in shares is not a whole number of lots)
- bad_rest_value, rest_key_missing
- budget_deferred, session_expired, too_many_instruments, not_in_universe
- no_session_phase (an observed book without a session phase)
- indicative_price_ignored (an auction price change without a new trade)
- universe_outdated (the universe is not for today's IST date)
Each meaning is one plain sentence.

5. adapters/kite/live-map.js (pure; imports '../../src/index.js' and '../../src/session.js')
Constants:
- KITE_SOURCE_IDS = {ws:'kite:ws', rest:'kite:rest-quote'}
- BOOK_LEVELS = 5
- DECLARED_FUTURES_UNITS = {volume:'shares', openInterest:'shares'}

paiseToPrice(paise) -> {minor: paise, scale: 2}. Anything that is not a safe integer > 0 throws PriceFormatError.
floatToPaise(value, tick, where)
- raw = value * 100 and p = Math.round(raw).
- Requires a finite value > 0 and |raw - p| <= min(0.01 * tickPaise, 0.5), else bad_price.
- Grid alignment is left to the constructor.
kiteTimeToInstant(text, where)
- 'YYYY-MM-DD HH:MM:SS' becomes '…T…+05:30', and a '+0530' suffix becomes '+05:30'.
- Anything else -> bad_timestamp.
bookLevels(levels, priceOf) -> {ok:true, levels, observed} | {ok:false, code, field}
- A level with quantity 0 is empty.
- An empty level before a non-empty one -> depth_gap.
- quantity > 0 with price 0 -> priceless_level.
- Empty levels are dropped.
- orderCount is set only when orders >= 1.

MapInput = {ok:true, input} | {ok:false, kind, code, field, message}

snapshotInputFromPacket(packet, {stock, dayStatus, receiveMs}) and snapshotInputFromRest(entry, {stock, dayStatus, receiveMs}):
- The packet must be from segment 1 in full mode, else not_full_mode.
- exchangeMs: exchangeTime * 1000 for packets, or kiteTimeToInstant(entry.timestamp) for REST. 0 or missing -> no_exchange_time.
- exchangeMs > receiveMs -> exchange_after_receive. Neither time is ever adjusted.
- tick = tickSizeOn(stock, istDate(exchangeMs)). Packet prices use paiseToPrice; REST prices use floatToPaise with that tick.
- phase = sessionPhaseAt({segment:'EQ', casEligible: true}, exchangeMs, dayStatus).phase.
- input = {id:'kite:depth:<SYM>:<receiveMs>', instrument: stock, venue:'NSE', unit:'shares', bids, asks, exchangeTime: formatIstInstant(exchangeMs), receiveTime: formatIstInstant(receiveMs), snapshotSemantics:'snapshot', coverage:{bid:{observed, expected:5, unit:'levels', truncated:false}, ask:{…}}, sessionPhase: phase, sourceId, provenance:'observed'}.

quoteInputFromPacket(packet, {stock, receiveMs}) and quoteInputFromRest(entry, {stock, receiveMs}):
- lastTradeTime 0 or null -> no_trade_time.
- lastPrice must be > 0.
- A trade time after receiveMs -> exchange_after_receive.
- input = {id:'kite:quote:<SYM>:<receiveMs>', instrument, lastPrice, exchangeTime: trade time, availableAt: formatIstInstant(receiveMs), sourceId, provenance:'observed'}.
- average_price is never mapped.

futuresInputFromRest(entry, {stock, futures, receiveMs}):
- volume and oi must be safe integers >= 0, else bad_quantity.
- Each must be divisible by futures.lotSize, else unit_contradiction.
- observedAt = kiteTimeToInstant(entry.timestamp).
- input = {id:'kite:futures:<TS>:<receiveMs>', futures, stock, volume:{value, unit:'shares', segment:'FUT'}, openInterest:{…}, observedAt, coverage:{observed:1, expected:1, unit:'quotes'}, availableAt: formatIstInstant(receiveMs), sourceId:'kite:rest-quote', provenance:'observed'}.

buildLiveRecord(kind:'Quote'|'LiquiditySnapshot'|'InstrumentContext', input) -> {ok:true, record} | {ok:false, kind, code, field, message}
- Calls the constructor and catches ContractError.

liveUnavailable(kind, code, registry) -> unavailable(kind, reason, {registry} when needed)
- reason is 'no_data_for_instrument' for no_trade_time and rest_key_missing, else 'failed_validation'.
- failed_validation exists after integration.

6. PLAN_SLICE4.md
The merged slice 4 design:
- phases and their reported sources;
- the day-status rule;
- packet layout;
- price and time rules;
- the auction indicative rule;
- the budget and stream constants;
- the payload schema (copied from LIVERUN's spec);
- the after-hours checks and market-hours checklist;
- the accepted and adapted critique amendments.

TEST SUPPORT test/_support/kite-packets.js
- fullPacket({token, lastPrice, lastQuantity, averagePrice, volume, buyQuantity, sellQuantity, open, high, low, close, lastTradeTime, oi, oiDayHigh, oiDayLow, exchangeTime, buy, sell})
- ltpPacket, quotePacket, indexPacket
- frame(packets)
- restEntry({…}): the REST /quote entry shape with synthetic values. Real 12 Oct values are never used: the after-hours shape is 0 bids and 1 ask followed by 4 zero levels.

## Tests
- test/session.test.js: SESS-1 a CAS stock on 13 Oct 2026 with dayStatus session: 08:59:59 closed, 09:00 pre_open, 09:15 continuous, 15:14:59 continuous, 15:15 closing_auction, 15:34:59 closing_auction, 15:35 closed, 15:50 post_close, 15:59:59 post_close, 16:00 closed.
- SESS-2 a non-CAS stock at 13 Oct 15:20 is continuous and at 15:45 closed; a CAS-eligible stock on 31 Jul 2026 at 15:20 is continuous; any stock on 31 Jul at 15:45 is post_close; FUT on 13 Oct at 15:39:59 is continuous and at 15:40 closed; FUT on 31 Jul at 15:35 is closed; FUT on 5 Dec 2025 at 09:05 is closed and on 8 Dec 2025 at 09:05 is pre_open.
- SESS-3 day status: a weekday with dayStatus unknown at 10:00 gives unknown; a closed day gives closed; Sunday 8 Nov with dayStatus session gives {unknown, special-session}; sessionWindows on a Saturday gives [].
- SESS-4 classifyDay: 499/1000 traded on a weekday gives unknown; 500/1000 gives session; a date in closedDates gives closed; a weekend with 0 traded gives closed.
- SESS-5 inputs: segment 'OPT' -> bad_enum; casEligible 'yes' -> bad_type; a bad date -> bad_date; ms -1 -> bad_timestamp; dayStatus 'open' -> bad_enum; windows are half-open and ascending.
- SESS-6 src/session.js passes violations() from test/_support/scan.js and runs under withDateGuard.
- TIME-7 formatIstInstant(Date.UTC(2026,9,13,5,32,4,350)) is '2026-10-13T11:02:04.350+05:30'; whole seconds have no fraction; the result round-trips through parseInstant; -1 and 1.5 give bad_timestamp.
- test/ticker.test.js: TICK-1 frames of [184, 8] packet lengths split correctly; Uint8Array.of(0) is a heartbeat; ArrayBuffer and offset subarray inputs both work.
- TICK-2 0 bytes -> frame_short; count 2 with one packet -> frame_truncated; a length past the end -> frame_truncated; extra bytes -> frame_trailing; count 0 gives no packets.
- TICK-3 a full packet decodes 16 distinct scalars and 10 depth entries; 0xFF padding changes nothing.
- TICK-4 0x80000001 reads as 2147483649; little-endian bytes parse differently.
- TICK-5 ltp, quote, index quote and index full packets decode their fields; an index change of -125 round-trips; a quote packet has no lastTradeTime or depth keys.
- TICK-6 token 408065 has segment 1, 12345602 segment 2 and 256265 segment 9; length 100 -> packet_length; a 184-byte packet on segment 9 -> packet_segment_mismatch.
- TICK-7 ticker.js has relative imports only, no clock, and frozen output.
- test/live-map.test.js: LIVE-1 a full packet gives a Quote input with lastPrice {68980, 2}; the record line reads 'Now ₹689.80 · as of 10:44:58' at tick 0.05; availableAt has '.350+05:30'; sourceId is kite:ws; displayStatus at receive + 1 s is 'Live'.
- LIVE-2 snapshot input: 3 bids and 2 empty levels give observed 3, expected 5, truncated false; orders 0 omits orderCount; exchangeTime comes from bytes 60-64; sessionPhase is continuous at 13 Oct 10:44:50 with dayStatus session. The record build is skipped until integration.
- LIVE-3 exchange time 0 -> no_exchange_time; 1 s after receive -> exchange_after_receive; equal to receive is accepted; lastTradeTime 0 -> no_trade_time.
- LIVE-4 level 2 empty with level 3 priced -> depth_gap; quantity 100 at price 0 -> priceless_level. After integration: 68982 paise at tick 0.05 -> tick_misaligned at bids[0].price; a crossed book at 10:44 -> crossed_book; the same at 09:05 (pre_open) or with dayStatus unknown is accepted.
- LIVE-5 REST: 689.8 -> 68980; 689.8000000000001 is accepted; 689.805 -> bad_price; '2026-10-13 10:44:58' and '…T00:00:00+0530' normalise; '10:44' -> bad_timestamp; last_trade_time null -> no_trade_time; an off-grid average_price is ignored.
- LIVE-6 futures: volume 31,500 and OI 2,10,000 at lot 700 read 'HINDALCO 27 Oct 2026 FUT · volume 31,500 shares · OI 2,10,000 shares · as of 16:53:09'; 31,550 -> unit_contradiction; 1.5 or -1 -> bad_quantity; read on 28 Oct the state is unavailable contract_expired.
- LIVE-7 every mapper runs under withDateGuard; Quote and InstrumentContext records revive through reviveRecord; LiquiditySnapshot revival with its phase is skipped until integration.
- LIVE-8 the after-hours REST shape (0 bids, 1 ask and 4 zero levels, timestamp 17:32:44 on a session day) gives phase closed and 1 ask level; after integration displayStatus at 17:33 is 'Market closed · as of 17:32:44'.
- LIVE-9 every code string returned by live-map.js and ticker.js (static scan for code: '…') is a key of LIVE_CODES or a ContractError code.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-1 codes.js (crossed_book, failed_validation, market_closed, sessionPhase optional); SE-2 text.js (PHASE_TEXT, STATE_TEXT.marketClosed and livePhase, reason texts); SE-4 evidence.js (sessionPhase, crossed check, market_closed stale); SE-5 display.js (bookLiveStatus, unknown-phase As of); SE-6 index.js (session exports, formatIstInstant); SE-15 SPEC SESS, TICK, LIVE and TIME rows.
