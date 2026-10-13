# Package MASTER: Kite instrument master, F&O-stock universe, probe on Kite lists

Depends on: nothing

## Files owned (write only these)
- market-xray/adapters/csv.js
- market-xray/probe/csv.js
- market-xray/adapters/kite/master.js
- market-xray/adapters/kite/universe.js
- market-xray/adapters/kite/files.js
- market-xray/adapters/kite/build-universe.js
- market-xray/adapters/kite/instruments.js
- market-xray/adapters/kite/config.js
- market-xray/probe/map.js
- market-xray/probe/load.js
- market-xray/MASTER.md
- market-xray/PROBE_1B.md
- market-xray/test/master.test.js
- market-xray/test/_support/kite-lists.js
- market-xray/test/kite.test.js
- market-xray/test/probe-map.test.js

## Spec
PURPOSE
Kite's daily NSE and NFO instrument lists become the dated instrument master. Ticks follow the month rule: a list's tick covers its whole calendar month and never crosses a month boundary.
The default universe is every NSE equity whose tradingsymbol is the underlying of a stock future in the same day's NFO list. It is sealed daily into data/universe/universe-<date>.json, which is gitignored.
The probe reads the Kite lists instead of the Upstox file.
On the real 12 Oct 2026 lists this gives:
- 213 members out of 219 futures underlyings;
- excluded: BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTY, NIFTYFPI, NIFTYNXT50;
- 0 rejected rows;
- near month 2026-10-27 for every member.
Do not edit any file outside filesOwned. Shared files are changed only by INTEGRATE.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/master.test.js test/kite.test.js test/probe-map.test.js test/probe-csv.test.js
Run it again with TZ=America/New_York and TZ=America/St_Johns.

CONSTRAINTS
- Node 22 built-ins only.
- master.js and universe.js are pure: no node: imports, no clock, no IO. Regex literals are allowed in adapters.
- files.js, build-universe.js, instruments.js and config.js may use node:fs, node:path, node:crypto and node:url. Only CLI main() reads the clock, through a nowMs parameter that defaults to Date.now().
- From src/, import only '../../src/index.js' and '../../src/time.js' (istInstant, istParts, dayDiff). formatCount may come from '../../src/text.js'.
- Errors are ContractErrors.
- Two new codes are added to src/codes.js by INTEGRATE:
  - snapshot_date: 'A dated instrument list or universe snapshot was used for a date it does not cover.'
  - duplicate_key: 'Two entries in one list or snapshot share a key that must be unique.'
  Until then, constructing them throws TypeError('Unknown error code <code>'). Write the code paths anyway; tests use expectContractCode.
- Tests use synthetic CSV text only.
- Never print tokens or secrets.

1. adapters/csv.js
The current probe/csv.js, moved verbatim. It exports parseRowsWithLines, parseRows and parseCsv.
probe/csv.js becomes a one-line re-export of those three names from '../adapters/csv.js'.

2. adapters/kite/master.js (pure)

Constants (all frozen):
- KITE_INSTRUMENT_COLUMNS = ['instrument_token','exchange_token','tradingsymbol','name','last_price','expiry','strike','tick_size','lot_size','instrument_type','segment','exchange']
- LIST_EXCHANGES = ['NSE','NFO']
- ALLOWED_PAIRS = {NSE:['NSE/EQ','INDICES/EQ'], NFO:['NFO-FUT/FUT','NFO-OPT/CE','NFO-OPT/PE']}, where a pair is segment/instrument_type
- KEPT_PAIRS = {NSE:'NSE/EQ', NFO:'NFO-FUT/FUT'}
- EQ_SERIES = 'EQ'
- FUT_SERIES = 'FUTSTK' (a Market X-Ray label)
- MASTER_SOURCE_ID = 'instrument-master'
- FALLBACK_READY_IST = {hour:9, minute:0} (proposed)
- LAST_MODIFIED_SLACK_MS = 300000
- MONTH_CODES = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC']
- REJECT_CODES, mapping code to meaning:
  - bad_token: not a positive integer without leading zeros
  - bad_symbol: not 1-40 of A-Z 0-9 & -
  - bad_price: tick_size not an exact positive decimal
  - bad_quantity: lot_size not a positive integer
  - bad_date: bad expiry
  - missing_field: a futures row with no name
  - unexpected_expiry: an equity row with an expiry
  - underlying_mismatch: a future tradingsymbol that is not name+YY+MON+FUT

parseKiteList(text, {exchange, file}) -> frozen KiteList
Throws bad_enum only for an unknown exchange. It never throws for bad content.
KiteList = {exchange, file, header, extra, total, ok, problems, rows, rejected, pairs, skipped}
KiteRow = {line, kind:'EQ'|'FUT', key:'<EX>:<tradingsymbol>', instrumentToken, exchangeToken, tradingsymbol, name:string|null, expiry:string|null, tickText, tick:Price, lotSize}
Rejection = {label:'<file> line <n>', code, field, message}
Steps:
(a) Call parseCsv. If it throws, add the problem '<file>: <message>' and stop.
(b) Each missing documented column adds the problem '<file>: missing column <c>'. Extra columns go to extra, not to problems.
(c) For every record (line = lines[i]):
  - count it in pairs;
  - a pair outside ALLOWED_PAIRS adds the problem '<file> line <n>: unexpected segment/type <pair>';
  - a record whose exchange differs from the list adds a problem;
  - a duplicate raw instrument_token, or a duplicate exchange:tradingsymbol, adds a problem naming both lines;
  - pairs that are allowed but not kept are counted in skipped.
(d) Checks on kept rows:
  - tokens must match ^[1-9][0-9]{0,15}$ and be safe integers, else bad_token;
  - tradingsymbol must match ^[A-Z0-9&-]{1,40}$, else bad_symbol;
  - tick is parsed with parsePrice; any error is bad_price;
  - lot_size must match ^[1-9][0-9]{0,8}$, else bad_quantity;
  - name is trimmed, and an empty name becomes null.
  For EQ rows, expiry must be '', else unexpected_expiry.
  For FUT rows: expiry goes through parseDate (else bad_date); name is required (else missing_field); and tradingsymbol must equal name + expiry.slice(2,4) + MONTH_CODES[month-1] + 'FUT', else underlying_mismatch.
(e) If no row was kept, add the problem '<file>: no <pair> rows (format change?)'.
(f) ok is true exactly when problems is empty.
last_price and strike are ignored.

listValidity({retrievedAt, lastModified}) -> {validFor, basis:'last-modified'|'retrieved-after-0900'}
- retrievedAt goes through parseInstant.
- lastModified is used when all of these hold:
  - it matches ^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$;
  - Date.parse of it is finite;
  - it is at most retrievedMs + LAST_MODIFIED_SLACK_MS.
  Then validFor = istDate(lastModified) and basis is 'last-modified'.
- Otherwise, if the IST time of retrieval is at or after 09:00 and the IST date is not the first weekday of its month, validFor = that date and basis is 'retrieved-after-0900'.
- Otherwise throw snapshot_date (kind 'InstrumentList', field 'retrievedAt') with the hint: no usable Last-Modified; fetch after 09:00 IST and not on a month's first weekday.
Also export isFirstWeekdayOfMonth(date): true when the date is Monday to Friday and every earlier day of its month is a Saturday or Sunday. Use Date.UTC with getUTCDay.

makeListDay({nse, nfo, nseMeta, nfoMeta}) -> frozen ListDay = {date, availableAt, lists:{NSE,NFO}, metas:{NSE,NFO}, assumptions}
- meta = {file, validFor, basis:'last-modified'|'retrieved-after-0900'|'file-name', retrievedAt, lastModified|null, sha256, rows}
- Throws bad_enum when either list is not ok (listing up to 10 problems) or the exchanges are wrong.
- Throws snapshot_date when the two validFor dates differ, or a FUT row expires before validFor.
- availableAt is the later of the two retrievedAt values.
- assumptions has one line per list: '<file> valid for <date>: <basis>'.

buildMaster(days) -> frozen {days (sorted by date), byDate: Map, rowsByDate: Map<date, Map<key,row>>}
Two days with the same date throw duplicate_key.

monthTickSchedule(master, key, onDate) -> [{from:'YYYY-MM-01', tick:Price}]
(1) Take onDate's month M. If no list in M contains the key, throw snapshot_date.
(2) Walk months M, M-1, ... while the month has a list containing the key.
(3) Within one walked month, all of that key's ticks must have the same text. Otherwise throw snapshot_date, naming both dates and ticks: 'tick changed within <month>; NSE reviews ticks monthly, so a mid-month change is refused'.
(4) Build entries oldest first, one per walked month. Drop an entry whose tick text equals the previous entry's.

lookupOn(master, key, onDate) -> {status:'absent', month} | {status:'found', row, listDate, file, availableAt, schedule}
- If onDate's month has no list, throw snapshot_date.
- The row comes from the latest list of that month dated on or before onDate; failing that, from the earliest list of the month.
- A FUT row with onDate later than its expiry throws snapshot_date ('contract expired').

instrumentInput(found, {sourceId = MASTER_SOURCE_ID} = {}) -> plain makeInstrument input
- EQ: id 'nse-eq-<ts>', exchange 'NSE', segment 'EQ', symbol ts, series 'EQ', currency 'INR', tickSchedule [{from, tick: formatPrice(tick)}], lotSize, sourceId, provenance 'observed', availableAt (the day's availableAt), sourceRef {file, row: line}.
- FUT: id 'nse-fut-<ts>', segment 'FUT', series 'FUTSTK', underlying = name, expiry, rollConvention 'single-named-contract'.
- sourceRef.file is the list file. When schedule[0].from is not the list date, it becomes '<file> (month rule from <from>)'.

instrumentOn(master, key, onDate, opts) -> Instrument
An absent key throws bad_enum ('<key> is not in the instrument list covering <onDate>').

findFutureKey(master, underlying, expiry, onDate) -> 'NFO:<ts>' | null
Uses the list that lookupOn would pick for onDate. It throws snapshot_date exactly as lookupOn does.

3. adapters/kite/universe.js (pure)

Constants:
- UNIVERSE_FORMAT = 'market-xray.universe'
- UNIVERSE_FORMAT_VERSION = 1
- UNIVERSE_RULE = 'fno-stock-futures-1'
- INDEX_UNDERLYINGS = ['BANKNIFTY','FINNIFTY','MIDCPNIFTY','NIFTY','NIFTYFPI','NIFTYNXT50','SENSEX']
- EXCLUSION_REASONS = ['index_future','no_equity_row','equity_row_rejected','future_row_rejected','config_exclude']
- MAX_MEMBER_CHANGE_PERMILLE = 100

Field lists (frozen, in canonical order):
- UNIVERSE_FIELDS = format, formatVersion, id, rule, date, availableAt, builtAt, config, sources, counts, excluded, rejected, assumptions, members, contentHash
- SOURCE_FIELDS = exchange, file, sha256, rows, validFor, validForBasis, retrievedAt, lastModified
- COUNT_FIELDS = nseRows, equityRows, indexRowsSkipped, nfoRows, futureRows, optionRowsSkipped, rejectedRows, futureUnderlyings, indexExcluded, noEquityRow, rowRejectedExcluded, configExcluded, members
- MEMBER_FIELDS = symbol, name, series, equity, futures, nearMonth
- EQUITY_FIELDS = id, tradingsymbol, instrumentToken, exchangeToken, tick, lotSize, line
- FUTURE_FIELDS = id, tradingsymbol, instrumentToken, exchangeToken, expiry, tick, lotSize, line
Ticks are stored as decimal text.

buildUniverse(day, {exclude = [], builtAt, previous = null, acceptChange = false}) -> draft without contentHash
- Any other option key throws unknown_field (kind 'buildUniverse'), so include is refused.
- builtAt earlier than day.availableAt throws time_order.
- Group EQ rows by tradingsymbol and FUT rows by name. Rejected rows are keyed by the raw NSE tradingsymbol or the raw NFO name, trimmed.
- For each futures underlying, in code-unit order:
  - in INDEX_UNDERLYINGS -> index_future;
  - its equity row was rejected -> equity_row_rejected;
  - no equity row -> no_equity_row;
  - any of its futures rows was rejected -> future_row_rejected;
  - listed in exclude -> config_exclude;
  - otherwise a member.
- exclude is sorted and deduplicated. Each entry must be a would-be member, else bad_enum.
- A member is {symbol, name, series:'EQ', equity:{...}, futures:[...], nearMonth: futures[0].tradingsymbol}. Futures are sorted by expiry; a repeated expiry throws duplicate_key.
- Members are sorted by code unit. No members throws bad_enum ('the universe is empty: the instrument lists may have changed format').
- previous: if (added + removed) x 1000 > previous member count x 100 and acceptChange is false, throw bad_enum naming the counts and --accept-change.
- counts follow COUNT_FIELDS.
- sources lists NSE, then NFO, from the metas.
- excluded is sorted by underlying. rejected is [{exchange, line, code, field}].
- assumptions, in this order:
  1. 'series EQ is assumed for each member: the Kite list has no series column, and a member is the NSE row whose tradingsymbol exactly equals a stock future's underlying name'
  2. 'a future's underlying is its Kite name column, which equalled an NSE equity tradingsymbol for every stock future observed (undocumented)'
  3. 'tick_size is read as rupees (undocumented; the values divide the rupee prices Kite returns)'
  4. 'ticks follow NSE's reported monthly review: a list's tick applies to its whole calendar month and never across a month boundary'
  5. 'futures series FUTSTK is a Market X-Ray label, not a source field'
  6. one validity line per list;
  7. '<ts> tick <x> differs from <SYM> tick <y>' for each such case.
- id = 'universe-<date>'; config = {exclude}.

canonicalUniverseJson(x) = JSON.stringify of {format, formatVersion, id, rule, date, config, sourceHashes: [{exchange, sha256}], counts, excluded, rejected, members}, with keys in that order. Every other field is outside the hash.

parseUniverse(jsonOrObject) -> frozen snapshot
Errors use kind 'UniverseSnapshot' and paths such as members[12].futures[0].expiry.
- unknown key -> unknown_field
- missing key -> missing_field
- wrong format, formatVersion other than 1, wrong rule, or id other than universe-<date> -> bad_enum
- bad date -> bad_date; bad instant -> bad_timestamp
- builtAt earlier than availableAt -> time_order
- sources other than [NSE, NFO] -> bad_enum; a validFor other than date -> snapshot_date
- counts that are not safe integers, or members count not equal to members.length -> bad_quantity
- an unknown exclusion reason -> bad_enum
- members not strictly increasing: equal neighbours -> duplicate_key, out of order -> bad_enum
- symbol other than equity.tradingsymbol -> bad_enum
- a token below 1 or not a safe integer -> bad_quantity
- any token repeated anywhere -> duplicate_key
- a tick that fails parsePrice -> bad_price
- lotSize or line below 1 -> bad_quantity
- empty futures -> bad_enum
- futures expiries strictly ascending, else duplicate_key; an expiry before date -> snapshot_date
- a futures tradingsymbol must start with symbol
- ids must be nse-eq-<sym> and nse-fut-<ts>
- nearMonth other than futures[0].tradingsymbol -> bad_enum
- contentHash must match ^[0-9a-f]{64}$, else bad_enum

assertUniverseFor(universe, asOf)
Throws snapshot_date unless istDate(asOf) equals universe.date ('universe of <date> used at <asOf>').

tokenIndex(universe, asOf) -> Map<token, {instrumentToken, exchange, tradingsymbol, segment:'EQ'|'FUT', symbol, expiry|null}>

universeInstruments(universe, master, asOf) -> {equities: Map<symbol,Instrument>, futures: Map<ts,Instrument>, refused: [{symbol, code, message}]}
- Calls assertUniverseFor.
- Uses instrumentOn for 'NSE:<sym>' and each 'NFO:<ts>', dated universe.date.
- A ContractError puts the member in refused. So does a master row whose token differs from the snapshot's (code snapshot_date).

universeEquityInstrument(universe, symbol) -> Instrument, for identity only
- tickSchedule [{from: '<YYYY-MM of date>-01', tick}]
- sourceRef.file 'universe-<date>.json (month rule from <YYYY-MM>-01)'
- availableAt = universe.availableAt
- An unknown symbol throws bad_enum.

memberInstrumentKey(member) -> for example 'NSE:EQ:M&M:EQ'.
universeChanges(previous, current) -> {added, removed, tickChanged:[{key,from,to}], lotChanged, tokenChanged}

4. adapters/kite/files.js (Node)
- DATA_DIR = market-xray/data/kite/ and UNIVERSE_DIR = market-xray/data/universe/ (both via fileURLToPath).
- LIST_FILE_PATTERN = /^instruments-(NSE|NFO)-([0-9]{4}-[0-9]{2}-[0-9]{2})[.]csv$/
- sha256Hex(text)
- ensurePrivateDir(dir): mkdir with recursive and mode 0o700, then chmod 0o700.
- writePrivateFile(file, text): write to '<file>.tmp-<pid>' with flag 'wx' and mode 0o600, rename, then chmod 0o600.

writeListFiles({dir, exchange, text, retrievedAt, lastModified}) -> {status, file, metaFile, validFor, basis, sha256, rows}
- Calls listValidity. A snapshot_date error means nothing is written.
- Files are instruments-<EX>-<validFor>.csv and .meta.json.
- status:
  - written: no file existed;
  - unchanged: same SHA-256 and a sidecar exists;
  - meta-added: same SHA-256 but no sidecar; the sidecar's retrievedAt is the CSV mtime, lastModified is null, validForBasis is 'file-name', and recheck is {retrievedAt, lastModified};
  - conflict: a different SHA-256; nothing is written.
- Folders are chmod 700 and existing list files chmod 600 on every run.
- Sidecar = {format:'market-xray.kite-list-meta', formatVersion:1, exchange, file, retrievedAt, lastModified, validFor, validForBasis, rows, sha256, missingColumns, extraColumns, recheck?}

listDates(dir) -> ascending dates that have both lists.

readListDay(dir, date) -> {ok:true, day, notes} | {ok:false, problems}
- With a sidecar: its validFor must equal the file-name date and its sha256 must match the file, else the problem '<file> changed since download'.
- Without a sidecar: the mtime's IST date must equal the name date and its IST time must be at or after 09:00, else a problem. Basis is 'file-name' and retrievedAt is the mtime ISO string.
- Then parseKiteList and makeListDay; ContractError messages become problems.

loadMaster(dir, onDate) -> {master, days:[{date,basis}], problems, notes}
Reads every list date in onDate's month and in the previous month. Failing days are skipped and listed in problems.

readUniverseSnapshot(date, dir = UNIVERSE_DIR) -> snapshot | null
Recomputes the hash. A mismatch throws bad_enum ('changed since it was sealed').

latestUniverseDate(dir, {before} = {}) -> latest snapshot date, strictly before 'before' when given.
sealUniverse(draft) -> parseUniverse with contentHash = sha256Hex(canonicalUniverseJson(draft)).

writeUniverseSnapshot(snapshot, dir) -> {status:'written'|'unchanged'|'metadata-updated', file}
A different contentHash for the same date throws duplicate_key. Files are written as JSON with 2-space indent.

5. adapters/kite/build-universe.js
CLI: npm run kite:universe -- [--date YYYY-MM-DD] [--exclude A,B] [--accept-change]
main({argv, print, dataDir, universeDir, nowMs}) -> {ok, status, file, snapshot}
- An unknown flag throws with a usage line.
- Default date = the latest of listDates. If there is none, print 'No saved instrument lists: run npm run kite:instruments' and return ok false.
- previous = the latest snapshot before date.
- builtAt = ISO string of nowMs.
- A ContractError prints its message, returns ok false and writes nothing.
Report lines:
- 'Universe <date> · rule fno-stock-futures-1 · <n> stocks'
- one line per list: rows, kept rows, skipped rows, rejected, valid for <date> (<basis>)
- 'Futures underlyings <n>', then excluded counts by reason with names
- 'Fewer than 3 contracts: SYM (n), …'
- 'Near month <expiry> for <n> stocks'
- 'WebSocket tokens (equity) <n> of 3,000 · quote keys (equity + near month) <m>'
- 'Changes since <prev>: …' (when a previous snapshot exists)
- 'Saved <file> (<status>)'
- 'Assumptions:', then '  - <text>' for each
Tokens are never listed. Counts use formatCount.

6. adapters/kite/instruments.js
- Re-exports KITE_INSTRUMENT_COLUMNS from master.js and DATA_DIR from files.js. Keeps checkInstrumentCsv, now using '../csv.js'.
- main argv[0] accepts nse, nfo or all, case-insensitive; the default is all. Anything else throws 'exchange must be one of NSE, NFO, ALL'.
- Per exchange: kiteGet; a non-ok response prints 'Kite refused …'.
- lastModified = res.headers?.get?.('last-modified') ?? null; retrievedAt is the ISO string of nowMs.
- writeListFiles: a snapshot_date error is printed and the result is not ok.
- Prints 'Saved <rows> <EX> instruments to <file> (<status>, valid for <date>, <basis>)'.
- A conflict prints 'CONFLICT: a different list is already saved for <date>; nothing was overwritten'.
- Returns {ok, results:[{exchange, status, file, validFor, basis, rows, missing, extra}]}.

7. adapters/kite/config.js
- configDir(env): if process.env.NODE_TEST_CONTEXT is set and env.MARKET_XRAY_CONFIG_DIR is undefined, throw Error('test_guard: tests must set MARKET_XRAY_CONFIG_DIR so the real settings folder is never read').
- loadConfig: if kite.env exists with (mode & 0o077) != 0, throw Error('<file> can be read by other users; run chmod 600 <file>').

8. Probe changes
probe/map.js:
- Remove MASTER_FIELDS, tickUnit, tickPrice, masterExpiry, indexMaster, tickScheduleFor, masterTick, isEquity and isFuture.
- SOURCES.master = 'probe:kite-instruments'.

fromCmRow(row, line, master, {cmRetrievedAt, cmFile}):
- A TradDt error is rejected as today.
- SctySrs other than 'EQ' -> rejected 'skipped' ('series <s> is not EQ; the Kite list names other series with a suffix').
- attempt(lookupOn(...)): a ContractError is rejected with its code (snapshot_date); absent -> no_master_match.
- The Instrument is built from instrumentInput with isin and series taken from the row.
- An off-grid LastPric blocks the row (tick_misaligned). An off-grid ClsPric becomes an assumption note only.
- VolumeContext availableAt = the later of cmRetrievedAt and found.availableAt.

fromFoRows(entries, master, stock, ctx):
- Takes expiries in order. findFutureKey runs inside attempt; a snapshot_date error is pushed and the loop stops.
- null -> no_master_match, then try the next expiry.
- instrumentOn builds the future (FUTSTK, lot from the list).
- An off-grid ClsPric -> tick_misaligned, then continue.
- Unit evidence uses the list's lot.
- The InstrumentContext is built as today.
fromDealRows is unchanged.

probe/load.js:
- Remove the flags master, master-retrieved-at and tick-unit. Add kite-dir.
- Required flags: --kite-dir, --cm, --symbol.
- Read CM first to get the symbol's EQ TradDt, then loadMaster(kiteDir, tradeDate).
- Print 'Kite list <nse> + <nfo> valid for <date> (<basis>)' for each day loaded, and 'MASTER CHECK FAILED: <problem>' for each problem.
- If no day covers the trade month, print 'MASTER CHECK FAILED: no Kite list covers <YYYY-MM>' and return {ok:false}.
- The rest of the output is unchanged.
PROBE_1B.md:
- 'How to run the probe' uses --kite-dir data/kite.
- Decision 4 is marked done (the probe reads the Kite lists; see MASTER.md).
- The instrument-master row reads 'Kite instrument list (adopted 2026-10-12)'.

9. MASTER.md
Sections:
- Purpose
- List files and sidecar, with the validity rules
- Column mapping: a table of Kite column against equity row, futures row and check
- Month rule, with the HINDALCO 2026 evidence: the tick moved between 0.05 and 0.10 four times, always on a month's first trading day
- Universe rule
- One table each under the headings 'Universe snapshot fields', 'Source fields', 'Count fields', 'Member fields', 'Equity fields' and 'Future fields'. The first column header is Field; cells are single backticked names in field-list order, with a Rule column.
- Token use: tokens are valid only on their list's date, and futures tokens are reused after expiry.
- Storage: the universe is mirrored into universe_snapshots (storage/migrations/001_init.sql) by bars:fetch. Kite recommends storing its list; this does not extend to quotes, depth or candles.
- The real 12 Oct numbers: ticks 0.01×34, 0.05×67, 0.1×91, 0.5×9, 1×8, 5×4; IEX and IREDA have 2 contracts; BAJAJHLDNG has 1.

TEST SUPPORT: test/_support/kite-lists.js
- csvOf(rows): the header plus 12-cell rows, with names quoted.
- Synthetic NSE_ROWS:
  - SYNA (token 900001, tick 0.05)
  - SYN&CO (900002, tick 0.1)
  - SYN-AUTO (900003, tick 1)
  - SYNA-BE (900004, tick 0.01)
  - INDICES/EQ 'SYNIDX 50' (900009, tick 0, lot 0)
- Synthetic NFO_ROWS:
  - SYNA26OCTFUT, SYNA26NOVFUT, SYNA26DECFUT (800001-800003; expiries 2026-10-27, 2026-11-23, 2026-12-29; lot 700; tick 0.05)
  - SYN&CO26OCTFUT (800004, lot 300, tick 0.1)
  - SYN-AUTO26OCTFUT and SYN-AUTO26NOVFUT (800005-800006, lot 75, tick 1)
  - NIFTY26OCTFUT (800007, lot 50)
  - NIFTYFPI26OCTFUT (800008)
  - SYNIDX26OCTFUT (800009)
  - one NFO-OPT/CE row and one NFO-OPT/PE row
- dayOf({date, nse, nfo, retrievedAt = '<date>T20:15:00+05:30'}) -> a ListDay with basis 'retrieved-after-0900'.
- expectContractCode(assert, fn, code) and expectContractCodeAsync: pass when the error is a ContractError with that code, or when the code is not in ERROR_CODES and the error is a TypeError with message exactly 'Unknown error code <code>'. Anything else fails.

## Tests
- test/master.test.js: MASTER-1 a Kite list parses into typed equity and futures rows; indices and options are counted, not kept. Expect 4 equity rows and 10 FUT rows; skipped {'INDICES/EQ':1} and {'NFO-OPT/CE':1,'NFO-OPT/PE':1}; SYNA tick {minor:5,scale:2}; SYN-AUTO tick {1,0}; line numbers are physical lines.
- MASTER-2 malformed rows are rejected with codes and lines, and file-level problems refuse the list. Row rejections: tick '0' and '1e-2' -> bad_price; token '0123' and 'abc' -> bad_token; lot '0' -> bad_quantity; expiry 2026-02-30 -> bad_date; equity with an expiry -> unexpected_expiry; LTF26OCTFUT named LT -> underlying_mismatch; SYNA26NOVFUT with expiry 2026-10-27 -> underlying_mismatch. File problems (ok false): a missing tick_size column, a duplicate token, a duplicate tradingsymbol, an NFO row in the NSE list, a cell-count error, the pair 'NFO_FUT/FUT', and zero kept rows.
- MASTER-3 list validity comes from Last-Modified, else a fetch at or after 09:00 IST that is not on a month's first weekday, else it is refused. 'Sun, 11 Oct 2026 02:44:35 GMT' -> 2026-10-11 last-modified. With no header: 2026-10-12T08:59:59+05:30 -> snapshot_date; 09:00:00 -> retrieved-after-0900; 2026-11-02T20:00+05:30 (first weekday) -> snapshot_date. A malformed header, or one more than 5 minutes after retrieval, is ignored.
- MASTER-4 a list day is refused when its lists disagree on the date (snapshot_date), hold a contract expired before it (snapshot_date), or are not ok (bad_enum).
- MASTER-5 the universe is every equity underlying a stock future. Members are ['SYN&CO','SYN-AUTO','SYNA']; excluded are NIFTY and NIFTYFPI (index_future) and SYNIDX (no_equity_row); SYNA-BE is never a member; nearMonth is SYNA26OCTFUT. A rejected SYNA26NOVFUT row -> future_row_rejected. Empty lists -> bad_enum. A previous snapshot with 30 members, against 3 now, -> bad_enum unless acceptChange.
- MASTER-6 exclude changes membership and is recorded sorted. Excluding a non-member -> bad_enum. Passing include -> unknown_field.
- MASTER-7 tick month rule. Lists on 12 Oct (0.05) and 20 Oct (0.05) give the schedule [{2026-10-01,0.05}] and cover 2026-10-31. With no Nov list, 2026-11-02 -> snapshot_date. Lists on 30 Oct (0.05) and 02 Nov (0.10): instrumentOn on 2026-11-05 gives [{10-01,0.05},{11-01,0.10}], and makeQuote on 30 Oct at 0.05 validates. 12 Oct 0.05 then 20 Oct 0.10 -> snapshot_date. Sep and Nov lists with an Oct gap: the Nov schedule starts 2026-11-01, and tickSizeOn on 2026-09-30 throws tick_schedule.
- MASTER-8 a futures contract is refused after expiry; tokenIndex and universeInstruments on another IST date throw snapshot_date; an absent key makes instrumentOn throw bad_enum and lookupOn return status absent; a mid-month conflict for one member puts it in refused while the others build.
- MASTER-9 snapshots round-trip and refuse malformed content: parseUniverse(JSON.stringify(sealed)) deep-equals sealed and is frozen; every mutation listed in parseUniverse throws its code.
- MASTER-10 the hash ignores builtAt, availableAt, retrieval metadata and assumptions, and changes with a member tick. writeUniverseSnapshot gives written, then unchanged, then metadata-updated (same lists with a new sidecar retrievedAt), then duplicate_key (different members).
- MASTER-11 Instruments: instrumentKey gives 'NSE:EQ:SYN&CO:EQ' and 'NSE:FUT:SYNA26OCTFUT:FUTSTK:2026-10-27'; sourceRef.file ends '(month rule from 2026-10-01)'; provenance is observed; universeEquityInstrument builds.
- MASTER-12 file handling. writeListFiles gives written, unchanged, meta-added (retrievedAt = mtime) and conflict, with folder mode 700 and file modes 600. readListDay: legacy mtime 07:00 IST on the name date is refused; mtime on a later date is refused; 20:15 on the same date is accepted as file-name; an edited CSV gives 'changed since download'.
- MASTER-13 the kite:universe CLI writes, then reports unchanged; a changed list tick gives a conflict and ok false with the file unchanged. The report names exclusions and 'of 3,000' and prints no token value.
- MASTER-14 the MASTER.md field tables equal UNIVERSE_FIELDS, SOURCE_FIELDS, COUNT_FIELDS, MEMBER_FIELDS, EQUITY_FIELDS and FUTURE_FIELDS in order (read with test/_support/markdown.js tableUnder).
- test/kite.test.js: KITE-1..7 keep their behaviour; tempEnv writes kite.env with mode 0o600. KITE-8 (rewritten): the fake fetch returns headers new Headers({'last-modified':'Sun, 11 Oct 2026 02:44:35 GMT'}) and the file is named …-2026-10-11.csv with matching sidecar fields; 'all' fetches NSE and NFO; a rerun is unchanged; a different body is a conflict with the original kept; no header at 07:00 IST gives ok false and writes nothing; a legacy CSV gets meta-added; files are mode 600; token and secret are never printed. KITE-9: kite.env with mode 0o640 is refused with 'chmod 600'; configDir({}) under NODE_TEST_CONTEXT throws test_guard.
- test/probe-map.test.js: PROBE-3 keeps the parseCount, priceText, dealDate and columnReport assertions only. PROBE-4: a CM row joins the Kite master by symbol; series and ISIN come from the row; tickSchedule[0].from is 2026-10-01; availableAt is the later time; off-grid LastPric -> tick_misaligned; unknown symbol -> no_master_match; a CM dated 2026-09-30 with only Oct lists -> snapshot_date; a BE row is skipped. PROBE-5: futures with series FUTSTK and the list lot; a first-expiry miss falls through with no_master_match; snapshot_date stops the loop; off-grid ClsPric -> tick_misaligned. PROBE-6 unchanged. PROBE-7: end to end with --kite-dir in a temp folder; records are ['Instrument','VolumeContext','Instrument','InstrumentContext','InstitutionalActivity']; 'Kite list … valid for' is printed; --master is an unknown flag; a missing --kite-dir throws; a list with a duplicate token prints MASTER CHECK FAILED and returns ok false.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-1 codes.js (snapshot_date, duplicate_key); SE-3 sources.js (instrument-master entry); SE-13 package.json (kite:universe); SE-15 SPEC.md (MASTER rule, §5, §6 and §11 tick bullet, §13); SE-16 DATA_CONTRACT.md (instrument-master row, Instrument limitations, verified definition); SE-17/18 STATUS and TODOS lines; SE-20 SRC-1. See sharedEditsMerged.
