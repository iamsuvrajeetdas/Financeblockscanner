# Package LIVERUN: Live store, Kite stream, REST quote client, 127.0.0.1 server, npm run live

Depends on: LIVECORE, MASTER, STORE, HISTORY

## Files owned (write only these)
- market-xray/adapters/kite/rest-quote.js
- market-xray/adapters/kite/stream.js
- market-xray/adapters/kite/live-store.js
- market-xray/adapters/kite/live-server.js
- market-xray/adapters/kite/live.js
- market-xray/test/stream.test.js
- market-xray/test/live-store.test.js
- market-xray/test/live-server.test.js
- market-xray/test/_support/fake-kite-ws.js

## Spec
PURPOSE
Run the read-only live path:
- one WebSocket in full mode for the universe equities;
- REST /quote for the startup seed, as a fallback, and for near-month futures every 60 s;
- a 1 s coalesced build cycle;
- a server on 127.0.0.1:4175 for ui/live.html with JSON and SSE.
History is read from the store. Nothing is written to disk or any database. Edit only filesOwned.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/stream.test.js test/live-store.test.js test/live-server.test.js
Repeat in the other two time zones.
Tests that need the integrated contract use { skip: !SOURCE_IDS.includes('futures-quotes') && 'needs INTEGRATE shared edits' }. This covers phases in records, failed_validation and futures-quotes.

IMPORTS
- LIVECORE: ticker.js, live-map.js, live-codes.js, src/session.js.
- MASTER: readUniverseSnapshot, loadMaster, DATA_DIR (files.js); universeInstruments, tokenIndex, assertUniverseFor (universe.js); loadConfig, sessionFile (config.js).
- adapters/kite/session.js: loadSession, kiteGet.
- STORE: openHistoryStore (store.js), used only in live.js.
- HISTORY: HISTORY_RULE_VERSION.
- src/index.js: makeSourceRegistry, PROPOSED_POLICY, unavailable, instrumentKey, istDate, formatIstInstant.

1. rest-quote.js
QUOTE_LIMITS = {maxKeys:500, minIntervalMs:1100, after429Ms:2000}
quotePath(keys) -> '/quote?i=' + encodeURIComponent(key) joined by '&i='
createQuoteClient({apiKey, accessToken, fetchImpl, clock}) -> {fetchQuotes(keys)}
fetchQuotes(keys) -> {ok, httpStatus, receiveMs (taken after the body is parsed), data, missing, kiteDateMs (from the Date header)|null, sessionExpired, permissionDenied}
- More than 500 keys throws.
- 403 with TokenException -> sessionExpired; any other 403 -> permissionDenied.
- A 429 delays the next request by 2,000 ms.

2. stream.js
Constants:
- WS_ROOT = 'wss://ws.kite.trade'
- STREAM_LIMITS = {maxTokens:3000, subscribeChunk:500, dataTimeoutMs:5000, checkEveryMs:1000, connectTimeoutMs:10000, backoffFirstMs:2000, backoffMaxMs:60000, maxAttempts:300, sessionCheckAfter:3}
- STREAM_STATES = ['idle','connecting','open','waiting','stopped','failed','session_expired']
kiteSocketUrl(root, apiKey, accessToken). The URL is never logged.
backoffDelayMs(n) = min(2000 * 2^(n-1), 60000)
createKiteStream({apiKey, accessToken, tokens, sessionExpiresAtMs, root, WebSocketImpl = globalThis.WebSocket, clock = {now, setTimeout, clearTimeout}, limits, checkSession, onFrame, onStatus}) -> {start, stop, status}
- 0 tokens or more than 3,000 throws Error('too_many_instruments: …').
- binaryType = 'arraybuffer' is set immediately after construction.
- On open: send {"a":"subscribe","v":[…]} in chunks of 500, then {"a":"mode","v":["full",[…]]} chunks. The state becomes open.
- Any message sets lastMessageAt.
- A 1-byte message counts as a heartbeat.
- Other binary messages go to onFrame(bytes, receiveMs = clock.now() as the first statement).
- Text {type, data}:
  - error -> lastError (sanitised, capped at 200 characters, with the key and token replaced by ***);
  - message -> lastNotice;
  - order -> ignored and counted;
  - bad JSON -> counted.
- A check timer runs every 1 s. More than 5 s without a message closes the socket with code 4000 and reconnects.
- After a close or error, unless stopped: attempt++. Above 300 the state is failed; otherwise waiting with backoff. The count resets after the first binary frame.
- After 3 consecutive failed opens, checkSession() is called. A 403 gives session_expired and stops.
- A timer at sessionExpiresAtMs sets session_expired and stops.
- stop() closes with code 1000 and clears every timer.
- Every reconnect resubscribes all tokens.
status() -> {state, since, attempt, nextRetryAt, lastMessageAt, lastBinaryAt, lastHeartbeatAt, lastError, lastNotice, counts:{frames, heartbeats, texts, textInvalid, orderPostbacksIgnored, reconnects}}

3. live-store.js
BUILD = {cycleMs:1000, budgetMs:50, logEveryMs:60000, futuresPollMs:60000, restFallbackMs:5000, restFallbackAfterMs:10000}
createLiveStore({universe, instruments:{equities, futures}, registry, clock, log = console.log, budget = BUILD}) -> store with:
- ingestFrame(bytes, receiveMs) -> {packets, dropped:{code:n}}
  - splitFrame and parsePacket.
  - A token not in tokenIndex -> unknown_token; a segment other than 1 -> unsupported_segment.
  - A packet whose exchange time is older than the kept one -> out_of_order. Equal times are kept.
  - Keeps latest[token] = {packet, receiveMs} and marks the token dirty.
- ingestRest(result) -> {applied, missing}
  - Takes the later exchange time for books and the later last-trade time for quotes. On a tie the WebSocket wins.
  - A key that is missing gives rest_key_missing.
  - Futures entries go through futuresInputFromRest.
- buildCycle() -> {built, deferred, ms}
  - If assertUniverseFor(universe, now) fails, the state becomes universe_outdated and nothing is built.
  - dayStatus = classifyDay({date: today, tradedCount = stocks whose latest lastTradeTime falls on today's IST date, watchedCount = member count}).
  - Dirty stocks are taken round-robin from a cursor that persists between cycles, until budgetMs is spent; the rest count as budget_deferred.
  - Each stock: snapshotInputFrom… then buildLiveRecord; quoteInputFrom… then buildLiveRecord.
  - Auction rule: when the stock's phase at receive time is pre_open or closing_auction and lastTradeTime has not advanced past the kept Quote's exchange time, keep the old Quote and count indicative_price_ignored.
  - A built snapshot without sessionPhase is refused with no_session_phase.
  - A failure replaces that slot with liveUnavailable(...) and records {kind, code, field}. The log line 'kite-live: excluded <Kind> <SYM> <code> <field>' is written once per (symbol, kind, code) per 60 s.
- stock(symbol) -> {symbol, records:[Quote|Unavailable, LiquiditySnapshot|Unavailable, InstrumentContext|Unavailable], checks:[{kind, code, field}]} | null
  - Slots without data are unavailable(kind, 'no_data_for_instrument', {registry}).
- summary() -> {date, stocks, withQuote, withBook, withFutures, excluded (at most 50), counts}
- dayStatus()
- quoteKeys({futures:true}) -> stock keys 'NSE:<SYM>' plus near-month 'NFO:<TS>'.

4. live-server.js
Constants:
- LIVE_HOST = '127.0.0.1'
- LIVE_PORT = 4175
- SSE = {intervalMs:1000, retryMs:2000, maxClients:8}
- HISTORY_CACHE_MS = 300000

livePayload({store, feed, clock, symbol, history, registry, policy}) -> plain JSON:
{v:1, asOf: formatIstInstant(now), registry:{mode:'live', connections:{…observed ids}}, policy:{maxDepthAgeMs, maxQuoteAgeMs, maxFuturesAgeMs, maxVolumeContextAgeMs, latestSessionDate?, latestFinalBarDate?}, feed:{state, since, attempt, nextRetryAt, lastMessageAt, lastError, restOnly, session:{expiresAt, expired}, clockSkewMs, dayStatus}, universe:{date, stocks, withQuote, withBook, withFutures, excluded:[{symbol, kind, code, field}]}, stock: null | {symbol, records:[JSON records], checks:[…], history: ComparisonResult JSON | Unavailable JSON}}
- Strings are capped at 80 characters and stripped of unsafe characters.
- The payload never contains a key or token.

createLiveServer({root, store, feed, clock, registry, policyFor, historyProvider, host = LIVE_HOST, port = LIVE_PORT, sse = SSE, setIntervalImpl, clearIntervalImpl}) -> {listen(): Promise<{port}>, close()}
- A host other than 127.0.0.1 throws.
- Only GET is allowed (405 otherwise).
- Host must be 127.0.0.1:<port> or localhost:<port>, else 421.
- An Origin, if present, must be http://127.0.0.1:<port> or http://localhost:<port>, else 403.
- /api/* requires Sec-Fetch-Site to be absent, same-origin or none, else 403.
- Routes:
  - '/' redirects 302 to /ui/live.html.
  - /ui/<[a-z0-9-]+>.(html|js|css|svg)
  - /ui/fonts/<[a-z0-9-]+>.ttf
  - /src/<[a-z0-9-]+>.js
  - /api/status
  - /api/universe -> {v, asOf, date, symbols, feed}
  - /api/stock?symbol=
  - /api/events?symbol= (SSE: 'retry: 2000' first, then 'event: stock' with JSON data every second; the client is removed on close; a ninth client gets 503)
  - Anything else is 404, as is an unknown symbol ({error:'not_in_universe'}).
- Headers:
  - X-Content-Type-Options: nosniff
  - Referrer-Policy: no-referrer
  - Content-Security-Policy: frame-ancestors 'none'
  - Cross-Origin-Resource-Policy: same-origin
  - Cache-Control: no-store on /api/*
  - correct Content-Type: text/html, text/javascript, text/css, image/svg+xml or font/ttf
- historyProvider = {connected:boolean, forSymbol(symbol) -> Promise<object|null>, latestFinalBarDate() -> Promise<string|null>}
  - Results are cached per symbol for 300 s.
  - A null result gives Unavailable JSON {kind:'Unavailable', missingKind:'HistoricalMatchSet', record:null, reasonCode: connected ? 'not_loaded' : 'not_connected', provenance:'observed'}.
  - policy gains latestSessionDate and latestFinalBarDate equal to latestFinalBarDate() when it is not null.

5. live.js (CLI npm run live -- [--symbols A,B] [--port N] [--no-stream] [--once] [--store local|supabase])
main({argv, env, print, nowMs, fetchImpl, WebSocketImpl, dataDir, universeDir, root, listen = true}) -> {ok:false, reason:'session'|'instruments'|'symbols', …} | {ok:true, port}
- loadConfig and loadSession. A missing session prints 'run npm run kite:login'.
- universe = readUniverseSnapshot(today); missing prints 'run npm run kite:instruments, then npm run kite:universe'.
- master = loadMaster(dataDir, today) and instruments = universeInstruments(universe, master, asOf); refused members are printed.
- Unknown --symbols are listed.
- registry = makeSourceRegistry({mode:'live', connections:{quotes:'observed', depth:'observed', 'instrument-master':'observed', 'futures-quotes':'observed', plus 'daily-bars':'observed' when --store is given}}).
- historyProvider from the store: getResult({instrumentKey, ruleVersion: HISTORY_RULE_VERSION, resultKind:'comparison'}).result, and latestBarSession().
- One REST seed request covers all keys (at most 500). The clock skew against the Date header is reported when |skew| > 2000 ms.
- Futures are polled every 60 s. Stocks fall back to REST every 5 s while the stream has not been open for 10 s.
- The stream runs unless --no-stream.
- The server starts on 127.0.0.1.
- --once: one REST request and one build, then print counts, exclusions by code, skew, and for each --symbols stock its Now, book sides and futures lines with displayStatus. It opens no socket or server, then exits.

## Tests
- test/stream.test.js: STREAM-1 on open only subscribe and full-mode messages are sent, in chunks of at most 500; binaryType is 'arraybuffer' before the first message; the URL carries the encoded api_key and access_token.
- STREAM-2 3,001 tokens or 0 tokens throw too_many_instruments.
- STREAM-3 a heartbeat is counted and not passed on; binary goes to onFrame with the clock time; an error text sets lastError without the token; order is ignored and counted; bad JSON is counted.
- STREAM-4 backoff is 2, 4, 8, 16, 32, 60, 60 s; the first binary frame resets it; 300 attempts give failed; 3 failed opens with checkSession 403 give session_expired.
- STREAM-5 5,001 ms of silence closes with 4000 and schedules a reconnect; a heartbeat every 4 s keeps the socket open.
- STREAM-6 with the fake server dropping the socket, the second connection resubscribes the same tokens in full mode.
- STREAM-7 stop() closes with 1000 and leaves no pending timers; status JSON holds neither the key nor the token.
- STREAM-8 end to end with Node's WebSocket against fake-kite-ws (node:http upgrade plus RFC 6455 framing): a heartbeat, a text message and a full frame arrive, and the parsed token and price come through onFrame.
- STREAM-9 at sessionExpiresAtMs (06:00 IST) on the fake clock the state becomes session_expired and no reconnect follows.
- test/live-store.test.js: LIVE-10 two packets for one token in one frame build once; an older exchange time gives out_of_order; a REST book is replaced by a newer WebSocket book but not by an older one; an unknown token gives unknown_token; segment 9 is unsupported_segment.
- LIVE-11 (skip until integration) of three stocks, one off-grid book is excluded with {LiquiditySnapshot, tick_misaligned, bids[0].price} and its slot reads 'Visible orders · Unavailable · failed the record check'; the other two load; the log is called once across 5 cycles within 60 s.
- LIVE-12 with a fake clock advancing 30 ms per build and a 50 ms budget, a cycle builds 2 and defers the rest, the deferred set rotates round-robin, and it never throws.
- LIVE-13 (skip until integration) every built snapshot carries a sessionPhase; an injected phase-less snapshot is refused with no_session_phase.
- LIVE-14 in pre_open, a packet whose lastPrice changed without a later lastTradeTime keeps the old Quote and counts indicative_price_ignored; an advanced lastTradeTime builds a new Quote; in continuous a new Quote is built normally.
- LIVE-15 the day status is session once at least 50% of stocks traded today and unknown below that; after IST midnight the store reports universe_outdated and builds nothing.
- LIVE-16 a static token scan of rest-quote.js, stream.js, live-store.js, live-server.js, live.js, ticker.js and live-map.js finds no writeFileSync, appendFileSync, createWriteStream, mkdirSync, rmSync, supabase-store or putBars.
- test/live-server.test.js: SERVE-1 host 0.0.0.0 throws; the server listens on 127.0.0.1.
- SERVE-2 Host evil.test gives 421; Origin http://evil.test gives 403; /api/stock with Sec-Fetch-Site cross-site gives 403; localhost:<port> gives 200.
- SERVE-3 /ui/live.html is 200 text/html with frame-ancestors; /ui/live-main.js is text/javascript; /ui/fonts/archivo-400.ttf is font/ttf; /src/index.js is 200; /src/../adapters/kite/config.js, /ui/%2e%2e/package.json and /data/kite/x.csv are 404; POST is 405.
- SERVE-4 /api/stock returns v 1, asOf in +05:30 form, registry, policy, feed, universe and records accepted by reviveRecord; an unknown symbol is 404 not_in_universe; Cache-Control is no-store; no secret appears in the body.
- SERVE-5 /api/events starts with 'retry: 2000', then sends 'event: stock' per tick; it stops on client close; a ninth client gets 503.
- SERVE-6 '/' redirects to /ui/live.html.
- SERVE-7 the CLI with temp folders: a missing session names npm run kite:login; a missing universe names kite:instruments and kite:universe; unknown --symbols are listed; no socket or server is opened.
- SERVE-8 the history provider: a cached result appears in stock.history and the policy gains latestFinalBarDate; no store gives Unavailable not_connected; one provider call per symbol per 300 s.
- SERVE-9 --once with a fake fetch prints Now, book and futures lines and exclusion counts, and opens no socket or server.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-3 sources.js futures-quotes; SE-11 copy.js source name; SE-13 package.json script live; SE-15 SPEC STREAM and SERVE rows and §16; SE-17/18/19 docs.
