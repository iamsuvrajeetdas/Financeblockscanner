# Shared edits (applied only by INTEGRATE)

Applied by INTEGRATE, in order. Code is exact. For the docs, the rows and sections are exact wherever drift tests read them.

SE-1 src/codes.js
- Header comment becomes: 'Every machine-readable code in one place. Wording lives in text.js. This module imports only ./history-codes.js, which imports nothing, so the domain layer never depends on wording.'
- Add import: import { HISTORY_ERROR_CODES, HISTORY_REASON_CODES, HISTORY_RECORD_FIELDS } from './history-codes.js';
- ERROR_CODES: add these after not_display_kind, then end the object with ...HISTORY_ERROR_CODES:
  - snapshot_date: 'A dated instrument list or universe snapshot was used for a date it does not cover.'
  - duplicate_key: 'Two entries in one list or snapshot share a key that must be unique.'
  - crossed_book: "An order book's best bid is at or above its best ask outside an auction phase."
- REASON_CODES: append 'failed_validation', 'market_closed', ...HISTORY_REASON_CODES.
- RECORD_FIELDS:
  - LiquiditySnapshot optional becomes ['sequence', 'sourceRef', 'sessionPhase'];
  - the object ends with ...HISTORY_RECORD_FIELDS.

SE-2 src/text.js
- Add import: import { HISTORY_REASON_TEXT } from './history-reasons.js';
- LABELS: add pastComparisons: 'Past comparisons'.
- MISSING_LABELS: add HistoricalMatchSet: 'Past comparisons'.
- Add, after STATUS:
  /** Wording for session phases other than continuous, closed and unknown (src/session.js). */
  export const PHASE_TEXT = Object.freeze({ pre_open: 'pre-open auction', closing_auction: 'closing auction', post_close: 'post-close session' });
- REASON_TEXT: add failed_validation: 'failed the record check', market_closed: 'market closed', ...HISTORY_REASON_TEXT.
- STATE_TEXT: add:
  marketClosed: (time) => `Market closed${SEP}as of ${time}`,
  livePhase: (phase) => `${STATUS.live}${SEP}${PHASE_TEXT[phase]}`,
- STATUS is unchanged.

SE-3 src/sources.js
- Add `const verified = (name) => ({ name, verification: 'verified' });`
- daily-bars:
  - candidates unchanged (Kite stays unverified);
  - entitlement: 'NSE terms reportedly bar automated collection; broker APIs need an account; Kite's terms bar databases and permanent copies without Zerodha's permission (Market X-Ray keeps a private, deletable store; STORAGE.md)';
  - limitations: 'No last-trade time, so a daily row cannot fill Quote.exchangeTime. Kite day candles are adjusted by the source (reported, Kite forum) and kept only once final, from 08:00 IST the next day; on 12 Oct 2026 the evening candle (close 886, volume 2,319,220) missed the closing auction and post-close trades (quote 882.5, 2,605,830), so each stored close is checked against Kite's next-day previous close. 2,000 days per request is reported. Bars cannot reconstruct order books or exact volume at price.'
- instrument-master:
  - candidates: [verified('Kite Connect instrument list'), unverified('Upstox instruments JSON (public)'), unverified('DhanHQ scrip master (public)'), unverified('NSE security master')];
  - cadence: 'daily; Kite generates its list once a day (fetched after 09:00 IST or dated by Last-Modified)';
  - entitlement: "Kite Connect account; Zerodha's docs recommend storing the daily list; NSE files reportedly member-only";
  - limitations: "Current tick and lot sizes only, with no ISIN and no series column; a list's tick applies to its whole calendar month (MASTER.md); exchanges reuse derivative tokens after expiry, so tokens are used only on their list's date."
- trading-calendar limitations: 'Holidays and special sessions come as circulars (reported); no machine-readable feed found. The history engine takes sessions from the daily bars; live phases take the day's status from observed trading; freshness still takes latestSessionDate from the caller.'
- corporate-actions limitations: 'Reportedly free-text purpose and no adjustment factor. Kite adjusts day candles itself (reported) and has no corporate-actions API, so history uses source-adjusted bars and says so.'
- Append after corporate-actions:
  { id: 'futures-quotes', kind: 'futures', connection: 'not_connected', candidates: [unverified('Kite Connect /quote (NFO)')], cadence: 'every 60 s while npm run live runs (proposed)', entitlement: 'Kite Connect market data on your own account; display only, no stored copies', limitations: 'Named contracts only; no continuous series. Kite reports volume and open interest in underlying shares (inferred from lot multiples on 12 Oct 2026; undocumented). Intraday values cover the session so far.' }
- KIND_SOURCES = { depth: ['depth'], institutional: ['institutional-disclosures'], futures: ['futures-eod', 'futures-quotes'], chart: ['daily-bars'], demo: ['fixture'] }
  connectionFor returns the strongest connection among its sources, with the same STRENGTH loop as sourceConnectionFor; fixture mode stays 'synthetic'.
- SOURCES_FOR_KIND:
  - InstrumentContext: ['futures-eod', 'futures-quotes'];
  - add DailyBarSeries, PriceVolumeEvent, HistoricalMatchSet and EventOutcome, each ['daily-bars'].
- Header comment: 'every candidate provider is unverified except the Kite instrument list, fetched and checked on 12 Oct 2026.'

SE-4 src/evidence.js
- Imports:
  import { SESSION_PHASES, AUCTION_PHASES } from './session.js';
  import { makeDailyBarSeries } from './bars.js';
  import { makeComparisonDefinition } from './comparison-definition.js';
  import { makePriceVolumeEvent } from './features.js';
  import { makeHistoricalMatchSet } from './matcher.js';
  import { makeEventOutcome } from './outcomes.js';
  import { matchSetStaleReason, matchSetPartialReason, MATCH_SET_HISTORICAL_REASON } from './history-state.js';
  Also import comparePrice and formatPrice, which are already imported.
- CONTRACT_VERSION = '2'. RECORD_KINDS comment: 'Record kinds implemented in slices 1 and 3'. Append: 'DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'HistoricalMatchSet', 'EventOutcome'.
- Add: export const DISPLAY_KINDS = Object.freeze(['Quote', 'ChartZone', 'LiquiditySnapshot', 'InstitutionalActivity', 'VolumeContext', 'VolumeProfile', 'InstrumentContext', 'HistoricalMatchSet', 'Unavailable']);
  It is not exported from index.js.
- POLICY_KEYS: append 'latestFinalBarDate'.
- readPolicy: checkShape optional becomes ['latestSessionDate', 'latestFinalBarDate']. The safeInt loop skips both date keys. Validate latestFinalBarDate with date(). If both are given and latestFinalBarDate > latestSessionDate, throw ContractError {kind: `${where}.policy`, field: 'latestFinalBarDate', code: 'time_order', problem: 'the latest final daily bar is after the latest completed session', got, expected: `on or before ${latestSessionDate}`, hint: "A session's daily bar is final only after the session completes."}.
- readCtx: also throw time_order when policy.latestFinalBarDate > the IST date of asOf (same wording as latestSessionDate).
- makeLiquiditySnapshot:
  - after snapshotSemantics: if (input.sessionPhase !== undefined) out.sessionPhase = oneOf(kind, 'sessionPhase', input.sessionPhase, SESSION_PHASES, id);
  - after asks:
    if (out.sessionPhase !== undefined && !AUCTION_PHASES.includes(out.sessionPhase) && out.sessionPhase !== 'unknown' && out.bids.length > 0 && out.asks.length > 0 && comparePrice(out.bids[0].price, out.asks[0].price) >= 0) { throw new ContractError({ kind, field: 'bids[0].price', code: 'crossed_book', id, problem: `best bid is at or above best ask during ${out.sessionPhase}`, got: `${formatPrice(out.bids[0].price)} / ${formatPrice(out.asks[0].price)}`, expected: 'best bid below best ask outside pre_open, closing_auction and unknown', hint: 'Only call-auction books can cross; check the session phase or drop this snapshot.' }); }
  - JSDoc: add sessionPhase? to LiquiditySnapshot.
- MISSING_KINDS = RECORD_KINDS.filter((k) => !['Instrument', 'SetupCandidate', 'DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'EventOutcome'].includes(k));
- staleRule:
  - first line: if (s.kind === 'LiquiditySnapshot' && s.sessionPhase === 'closed') return { state: 'stale', reason: { code: 'market_closed' } };
  - before return null: if (s.kind === 'HistoricalMatchSet') { const hit = matchSetStaleReason(s, p); if (hit) return { state: 'stale', reason: hit }; }
- partialRule: if (s.kind === 'HistoricalMatchSet') { const hit = matchSetPartialReason(s); if (hit) return { state: 'partial', reason: hit }; }
- historicalRule: if (s.kind === 'HistoricalMatchSet') return { state: 'historical', reason: { code: MATCH_SET_HISTORICAL_REASON } };
  DRIFT-7 sees no literal here; 'daily_comparison' is in REASON_CODES.
- evidenceState guard: replace the Instrument/SetupCandidate check with: if (!DISPLAY_KINDS.includes(subject.kind)) throw not_display_kind. The problem and hint are as today.
- CONSTRUCTORS: add DailyBarSeries, PriceVolumeEvent, ComparisonDefinition, HistoricalMatchSet and EventOutcome.

SE-5 src/display.js
- Imports:
  - add PHASE_TEXT from './text.js';
  - add `import { dailyComparisonText, staleComparisonText, HISTORY_TEXT } from './history-text.js';`
- evidenceLabel: case 'HistoricalMatchSet': return LABELS.pastComparisons;
- evidenceParts: case 'HistoricalMatchSet': segments = [seg('basis', dailyComparisonText(subject.reference.sessionDate)), seg('count', HISTORY_TEXT.found(subject.counts.found, subject.counts.matured, subject.counts.pending))]; break;
- stateText:
  - current: first add if (subject.kind === 'LiquiditySnapshot' && subject.sessionPhase === 'unknown') return currentAsOfText(formatTimeRelative(timeOfState(subject), asOfMs));
  - historical: first add if (subject.kind === 'HistoricalMatchSet') return dailyComparisonText(subject.reference.sessionDate);
  - stale: if (reason.code === 'market_closed') return STATE_TEXT.marketClosed(formatTimeRelative(timeOfState(subject), asOfMs)); if (subject.kind === 'HistoricalMatchSet') return staleComparisonText(subject.reference.sessionDate);
  - partial: if (subject.kind === 'HistoricalMatchSet') return STATE_TEXT.partial(subject.searchWindow.sessionsWithFeatures, subject.searchWindow.sessions, 'sessions');
- statusParts Live branch becomes:
  else if (state.state === 'current' && subject.kind === 'Quote') { status = STATUS.live; } else if (state.state === 'current' && subject.kind === 'LiquiditySnapshot') { status = bookLiveStatus(subject, text); } else { status = text; }
- Add:
  function bookLiveStatus(snapshot, text) { const phase = snapshot.sessionPhase; if (phase === undefined || phase === 'continuous') return STATUS.live; if (phase === 'unknown') return text; return STATE_TEXT.livePhase(phase); }
  'closed' never reaches it: closed books are stale.

SE-6 src/index.js
- Codes line: add FEATURE_REASON_CODES and COMPARISON_REASON_CODES via a new line: export { FEATURE_REASON_CODES, COMPARISON_REASON_CODES } from './history-codes.js';
- The time line gains formatIstInstant.
- Add:
  export { SESSION_PHASES, AUCTION_PHASES, DAY_STATUSES, CAS_START_DATE, sessionWindows, sessionPhaseAt, classifyDay } from './session.js';
  export { makeDailyBarSeries, decimalFromFloat, barRowsFingerprint, barSeriesFingerprint, barFinalAt, PRICE_BASES, MAX_BAR_SCALE, DAY_BAR_FINAL_AFTER } from './bars.js';
  export { buildSessionCalendar, latestBarSession } from './calendar.js';
  export { makeComparisonDefinition, PROPOSED_COMPARISON, HISTORY_RULE_VERSION, RULE_VERSIONS } from './comparison-definition.js';
  export { makePriceVolumeEvent, buildPriceVolumeEvents, matchFeatures } from './features.js';
  export { makeHistoricalMatchSet, matchEpisodes } from './matcher.js';
  export { makeEventOutcome, measureOutcomes, summarizeOutcomes } from './outcomes.js';
  export { matchSetState } from './history-state.js';
  export { compareHistory, countComparable, comparisonUnavailable, historyCacheKey, reviveComparisonResult, HISTORY_ENGINE_VERSION } from './comparison.js';
  export { comparisonView } from './comparison-display.js';
- history-fixtures.js is never imported.

SE-7 src/fixtures.js
FIXTURE_POLICY = Object.freeze({ ...PROPOSED_POLICY, latestSessionDate: '2026-10-08', latestFinalBarDate: '2026-10-08' });

SE-8 ui/model.js
- Delete the local definitions of: joinSegments, segmentText, evidenceOf, notLoaded, versionsFor, stateCtx, statusFor, nonCurrentStateText, missingText, primaryRecord, pick, nowBlock, latestReports, kindForSection, titleFor, missingSection, ordersSection, zonesSection, reportedSection, tradedSection, lineSection.
- Add:
  import { joinSegments, segmentText, evidenceOf, versionsFor, stateCtx, statusFor, nonCurrentStateText, primaryRecord, pick, nowBlock, latestReports, titleFor, missingSection, ordersSection, zonesSection, reportedSection, tradedSection, lineSection } from './sections.js';
  import { comparisonView } from '../src/comparison-display.js';
- Add instrumentKey to the ../src/index.js import. Remove imports that are now unused.
- buildDetail:
  - env = readInput('buildDetail', input, ['asOf', 'policy', 'registry'], ['history']);
  - history = readHistory('buildDetail', input.history, setup, env);
  - the sections list replaces the static history entry with historySection(setup, env, history).
- Add:
  function readHistory(where, value, setup, env) {
    if (value === undefined) return undefined;
    if (!isRegistered(value)) throw fail(where, 'history', 'unvalidated_record', 'history was not built by compareHistory() or unavailable()', value?.kind ?? value, 'a ComparisonResult or an Unavailable value for HistoricalMatchSet', 'Pass history through reviveComparisonResult() at a JSON boundary.');
    const isResult = value.kind === 'ComparisonResult';
    const isMissing = value.kind === 'Unavailable' && value.missingKind === 'HistoricalMatchSet';
    if (!isResult && !isMissing) throw fail(where, 'history', 'bad_enum', 'history is not a comparison result', value.kind, 'ComparisonResult | Unavailable(HistoricalMatchSet)', 'Pass the value compareHistory() returned.');
    if (isResult && instrumentKey(value.instrument) !== instrumentKey(setup.instrument)) throw fail(where, 'history', 'instrument_mismatch', 'history belongs to another stock', value.instrument.symbol, setup.instrument.symbol, "Pass the stock's own history.");
    if (isResult && parseInstant(value.availableAt) > env.asOfMs) throw fail(where, 'history', 'time_order', 'history became available after the screen time', value.availableAt, `at or before ${env.asOf}`, 'Render at or after the history time.');
    if (value.provenance !== setup.provenance) throw fail(where, 'history', 'bad_enum', 'history provenance differs from the setup', value.provenance, setup.provenance, 'Keep demo and observed data apart.');
    if (env.registry.mode === 'fixture' && value.provenance === 'observed') throw fail(where, 'history', 'bad_enum', 'a fixture-mode registry was given observed history', 'observed', 'synthetic history only', 'Use a live registry for observed data.');
    return value;
  }
  function historySection(setup, env, history) {
    if (history === undefined || history.kind === 'Unavailable') return missingSection('history', setup, env, history === undefined ? [] : [history]);
    const view = comparisonView(history, { asOf: env.asOf, policy: env.policy });
    if (!view.available) return { key: 'history', title: titleFor('history'), missing: view.missing, status: view.status };
    return { key: 'history', title: titleFor('history'), status: view.status, history: view };
  }
- SPEC §12 module row: buildDetail(setup, {asOf, policy, registry, history?}).

SE-9 ui/render.js
- Add import: import { historyBody } from './history-render.js';
- In sectionNode, after the sides line: if (section.history) node.append(historyBody(doc, section.history));

SE-10 ui/main.js
- Add import: import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
- openDetail: renderDetail(doc, detailInner, buildDetail(setup, { ...env, ...(FIXTURE_HISTORY[setup.instrument.symbol] ? { history: FIXTURE_HISTORY[setup.instrument.symbol] } : {}) }));

SE-11 ui/copy.js
- Remove sections.history and historyReason.
- sourceNames: add 'futures-quotes': 'Futures quotes'.

SE-12 ui/styles.css
Append:
.history-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin-block: 0.5rem; }
.history-table th { text-align: left; font-weight: 600; padding: 0.25rem 0.5rem 0.25rem 0; }
.history-table td { padding: 0.25rem 0.5rem; }
.history-more > summary { cursor: pointer; margin-block: 0.5rem; }
.history-list { padding-inline-start: 1rem; }

SE-13 package.json
- description: 'Market X-Ray: evidence contract, slice 2 screen, same-stock daily history, private storage and the read-only live Kite lookup.'
- Add scripts after kite:instruments:
  "kite:universe": "node adapters/kite/build-universe.js",
  "secret:set": "node adapters/secrets/secret-set.js",
  "storage:ack": "node adapters/storage/ack.js",
  "storage:check": "node adapters/storage/check.js",
  "storage:purge": "node adapters/storage/purge.js",
  "bars:fetch": "node adapters/kite/daily-bars.js",
  "history": "node jobs/history.js",
  "live": "node adapters/kite/live.js"

SE-14 .gitignore (repository root)
Under the secrets block, add:
# Store and Kite settings live in ~/.config/market-xray; never commit a copy
*.env
data/ already covers data/kite, data/universe and data/store.

SE-15 SPEC.md
- Line 3: 'Contract version `2`. Slices 1–4 of the build in `CLAUDE_BUILD_HANDOFF.md` §3 (slice 5 not built).'
- Line 5: change 'It has no network access, no adapters and no ranking. All data in this slice is synthetic.' to 'src/ has no network access and no ranking; adapters live outside src/. Fixtures are synthetic.'

§1 rows changed:
- TIME: replace 'IST is a fixed +05:30 offset; the NSE session is 09:15–15:30 IST.' with 'IST is a fixed +05:30 offset; volume buckets use regular continuous trading, 09:15–15:30 IST; live session phases come from `src/session.js` (SESS).'
- DISP: append ' For an order book with a session phase, `Live` appears only in continuous trading (SESS).'
- SRC: replace 'In this slice only `fixture` is connected, as `synthetic`.' with 'In fixture mode only `fixture` is connected, as `synthetic`; `npm run live` builds a live registry in which `quotes`, `depth`, `instrument-master` and `futures-quotes` are `observed`, and `daily-bars` when a store is configured.'
- UI: append ' The detail's Past comparisons come from `comparisonView`; the slice 4 lookup (`ui/live.html`) shows only observed records revived from the local live server, through the same section builders (`ui/sections.js`), never fixtures; its Content-Security-Policy differs from the slice 2 page only by `connect-src 'self'`.'
- KITE: append ' Day candles come from `/instruments/historical/<token>/day` at about 3 requests a second at most, in chunks of at most 1,800 days (2,000 is reported).'
- FIX: append ' Synthetic daily series cover every history state: full, sparse, pending, insufficient baseline, partial coverage, none comparable, unavailable and not loaded.'

§1 rows added:
| MASTER | Kite instrument lists are saved one file per exchange and validity date in the gitignored `data/kite/`, with a sidecar recording how the date was set (Last-Modified, or a fetch at or after 09:00 IST not on a month's first weekday). A list's tick applies to its whole calendar month and never across a month boundary; a tick that changes within a month is refused. Tokens and universes are used only on their own date (`snapshot_date`). The default universe is every NSE equity whose tradingsymbol is the underlying of a stock future in the same day's NFO list; index futures, underlyings without an equity row and stocks with a rejected row are excluded and named; an empty or sharply changed universe is refused. Snapshots are sealed by a hash over list hashes and members. |
| STORE | Node storage keeps only daily bars of the universe, universe snapshots, a run log and computed history, never ticks, quotes or depth. Supabase is reached only through PostgREST in schema `market_xray` of project `zvxgvakamywpuqpwxjij`, with the secret key from `~/.config/market-xray/supabase.env` on the `apikey` header only. Every table has RLS on, no policies and no grants to `anon` or `authenticated`, which `npm run storage:check` verifies. Prices are decimal text. A series is replaced by writing a new version and switching one pointer. No store is chosen automatically; tests cannot reach a real store; `npm run storage:purge -- --yes` deletes everything. |
| SECRET | Secrets and the storage acknowledgement are typed by the user at a hidden prompt in a terminal (`npm run secret:set -- supabase`, `npm run storage:ack`), never echoed, printed or written outside `~/.config/market-xray/` (file mode 600, folder 700). Loaders refuse a settings file other users can read, and errors redact keys. |
| FETCH | `npm run bars:fetch` reads Kite day candles for the universe at about 3 requests a second at most. It keeps a candle for session D only when retrieved at or after 08:00 IST on D+1, converts floats to exact decimals without rounding, and marks the latest close `matches`, `differs` or `unchecked` against Kite's `/quote/ohlc` previous close. It detects restatements on a 14-day overlap and a weekly reconcile, and is incremental, idempotent and resumable. A bad candle stops only its stock. Storing needs the user's acknowledgement of Kite's storage terms. |
| JOB | `npm run history` builds daily series from the store, verifies each series fingerprint, builds the calendar from the universe's bars, and caches one comparison per stock and rule version; before a rule's freeze instant it prints counts only. |
| BARS | `DailyBarSeries` holds final daily bars as exact decimals (`decimalFromFloat`: shortest round-trip text, at most 8 decimals, never rounded). Source-adjusted bars are labelled adjusted and never tick-checked; as-traded bars are tick-checked on their own date. A bar is final from 08:00 IST on the next calendar day. |
| CAL | Sessions come from the bars: one series makes every bar date a session; several make a date a session when at least half the series covering it have a bar. A session is short when the median full-session volume ratio across at least 20 series is below 0.40×; with fewer series it is only flagged as suspected and still counts. No holiday list is read. The calendar has a fingerprint. |
| FEAT | A `PriceVolumeEvent` holds one session's close and volume and features from bars at or before it only: close-to-close return in ppm; direction with a ±0.25% flat band; full-session volume against the median of the 20 preceding valid sessions within 30; the sample standard deviation of the 20 prior returns; the move in hundredths of it; and the prior 20-session trend. Integer arithmetic only; a missing input makes the features unavailable with a reason, never zero. |
| EPIS | Episodes are generated in date order: a session triggers when it enters the condition, a continuing run counts once, and an entry within 5 sessions of the previous episode is suppressed with its run. The reference session and later ones never trigger. An episode is matured when its 5th subsequent session is at or before the reference. Last 10 is the 10 most recent matured episodes and Last 5 the newest 5 of those; fewer are shown when fewer exist, and the criteria never relax. |
| BOUND | Matching sees no prices or returns: `matchEpisodes` takes only `MatchFeatures` views, and `src/matcher.js` imports none of the bar, feature, outcome or comparison modules. Its trigger decisions do not change when later sessions change (a property test). Later sessions' direction reaches the matcher only as features of those sessions, so outcomes are protected by the frozen rule: constants are frozen at an availability instant before any outcome is computed, `compareHistory` and `measureOutcomes` refuse an earlier `asOf`, and `RULE_VERSIONS` is append-only. |
| OUT | An `EventOutcome` gives the closes of the 1st, 3rd and 5th subsequent sessions and exact returns against the episode close, classified higher, lower or flat with the same band; a missing session makes only that horizon unavailable. The same-stock baseline removes only the volume condition, spans the displayed Last 10, and needs at least 20 matured episodes, else `Insufficient comparable history`. Returns are price changes before costs, never wins, probabilities or forecasts. |
| HIST | `compareHistory` is deterministic for one instrument, reference session, rule version, series fingerprint and calendar fingerprint, and reads no clock. Wording comes from `src/history-text.js`: `Daily comparison · based on <date>`; `Stale · based on <date>` when a later final bar exists; `Partial coverage · <n>/<m> sessions`; `Demo data` for synthetic history; every rupee amount says `adjusted close`. |
| SESS | Session phases come from `src/session.js` in IST: pre-open, continuous, closing auction (stocks with derivatives from 3 Aug 2026), post-close and closed, by date and instrument class. The timings are reported and proposed until checked in market hours. A day is a session only when at least half the watched stocks traded that IST date; a weekday without such trades, and any weekend session, is `unknown`. Books carry the phase at their exchange time: `Live` only in continuous trading, `Live · <phase>` in an auction or post-close, `As of <time>` when unknown, and a book in phase `closed` is stale and reads `Market closed · as of <time>`. A crossed book is accepted only in `pre_open`, `closing_auction` or `unknown`, or without a phase. |
| TICK | `adapters/kite/ticker.js` parses Kite WebSocket binary messages as documented: big-endian unsigned values, a 2-byte packet count and 2-byte lengths, packets of 8, 28, 32, 44 or 184 bytes, integer paise, epoch seconds and a 1-byte heartbeat. A length mismatch or an undocumented length is refused, never padded. |
| LIVE | `adapters/kite/live-map.js` and `live-store.js` follow section 11. They expect five levels, set `truncated` false and drop trailing empty levels. Exchange time is required and never adjusted, and receive time comes from the local clock. Prices are exact paise or checked floats. Futures quantities are in declared shares, checked against the lot. An auction's indicative price never becomes Now. A failing record is excluded with `{kind, field, code}` shown and logged, while the rest load. Nothing is stored. |
| STREAM | `adapters/kite/stream.js` holds one read-only WebSocket (subscribe and full mode only). It reconnects with capped backoff after a close or 5 s of silence, resubscribes every token, stops at the session's 06:00 IST expiry, and refuses more than 3,000 instruments. |
| SERVE | `npm run live` serves `ui/`, `src/` and same-origin JSON and event-stream endpoints on 127.0.0.1 only. It refuses foreign Host and Origin headers and cross-site fetches, serves only whitelisted files, writes nothing, and never sends a key or token to the page. |

Further rules:
- Replace the 'Trading calendar' bullet with: 'No calendar source is connected. Evidence freshness takes `policy.latestSessionDate`, and daily comparisons take `policy.latestFinalBarDate` (the latest session whose daily bar is final, never after `latestSessionDate`), from the caller. The history engine derives sessions from daily bars (CAL); live phases take the day's status from observed trading (SESS).'
- Replace 'Special sessions' with: 'Volume buckets use regular continuous trading, 09:15–15:30 IST: elapsed minutes 1–374, or null for the full session. Closing-auction buckets are not modelled, and no live volume ratio is built until the session model is confirmed in market hours (TODOS.md). Weekend sessions such as Muhurat read `unknown`.'
- Replace 'Crossed books' with: 'A snapshot with a `sessionPhase` may cross only in `pre_open`, `closing_auction` or `unknown`; without a phase (slice 1 fixtures) a crossed book is accepted.'

§2: add one row per new src/index.js export, with signature, return and throws taken from the HISTORY and LIVECORE specs:
- formatIstInstant
- SESSION_PHASES, AUCTION_PHASES, DAY_STATUSES, CAS_START_DATE, sessionWindows, sessionPhaseAt, classifyDay
- FEATURE_REASON_CODES, COMPARISON_REASON_CODES
- makeDailyBarSeries, decimalFromFloat, barRowsFingerprint, barSeriesFingerprint, barFinalAt, PRICE_BASES, MAX_BAR_SCALE, DAY_BAR_FINAL_AFTER
- buildSessionCalendar, latestBarSession
- makeComparisonDefinition, PROPOSED_COMPARISON, HISTORY_RULE_VERSION, RULE_VERSIONS
- makePriceVolumeEvent, buildPriceVolumeEvents, matchFeatures
- makeHistoricalMatchSet, matchEpisodes
- makeEventOutcome, measureOutcomes, summarizeOutcomes
- matchSetState
- compareHistory, countComparable, comparisonUnavailable, historyCacheKey, reviveComparisonResult, HISTORY_ENGINE_VERSION
- comparisonView
Also change:
- makeLiquiditySnapshot throws: add crossed_book;
- evidenceState throws: not_display_kind for any non-display kind;
- RECORD_KINDS: 'the fourteen kinds implemented in slices 1 and 3';
- SOURCE_REGISTRY: 'all 14 sources';
- CONTRACT_VERSION: '2'.

§3: add the row | `HistoricalMatchSet` | Past comparisons | `Daily comparison · based on 09 Oct 2026 · 7 comparable episodes · 7 with all outcomes · 0 pending` |

§4:
- unavailable: add 'a comparison whose reference has no bar or no features'.
- stale: add 'an observed book in phase closed (`Market closed · as of <time>`); a comparison based on a session before the latest final bar (`Stale · based on <date>`)'.
- partial: add 'a comparison searched over fewer sessions with data than sessions'.
- historical: add 'a comparison (`Daily comparison · based on <date>`)'.
- current status: '`Live` (observed quote, or observed book in continuous trading or without a phase), `Live · <phase>` (pre-open auction, closing auction, post-close session), `As of <time>` (phase unknown, futures, volume), `Active zone`, or empty'.

§5 rows added:
- 'A dated instrument list, universe or token used for a date it does not cover' -> throw `snapshot_date`
- 'A crossed or locked book outside an auction phase' -> throw `crossed_book`
- 'A float price that is not exact within its allowed decimals' -> throw `float_price`
- 'A bar with high below its open, close or low' -> throw `bar_invalid`
- 'A comparison whose reference is missing, featureless or whose bars failed their check' -> an unavailable ComparisonResult
- 'Fewer comparable episodes than 5 or 10' -> show the ones that exist with the count; never pad
- 'Fewer than 20 matured baseline episodes' -> `Insufficient comparable history` with the count
- 'Records from different series, calendars or rule versions' -> throw `series_mismatch`
- 'A live record that fails construction' -> excluded by the adapter; the lookup shows `Unavailable · failed the record check` and `{kind, field, code}`

§6: add a row with anchor <a id="err-<code>"></a> for each of snapshot_date, duplicate_key, crossed_book, float_price, bar_invalid, feature_invalid, episode_invalid, selection_invalid, outcome_invalid and series_mismatch, each Meaning equal to ERROR_CODES.

§7 glossary:
- Futures context Source id becomes `futures-eod`, `futures-quotes`.
- Add the rows:
| Daily bars | `DailyBarSeries` | `daily-bars` | — | — |
| Session features | `PriceVolumeEvent` | `daily-bars` | — | — |
| Comparison rules | `ComparisonDefinition` | `daily-bars` | — | — |
| Past comparisons | `HistoricalMatchSet` | `daily-bars` | — | Past comparisons |
| Episode outcome | `EventOutcome` | `daily-bars` | — | — |

§8:
- Sparse / pending history: slice 3 | found, matured and pending counts; fewer than five shown unpadded; pending listed separately; `Insufficient comparable history` for a baseline under 20; partial coverage for gaps.
- Live: slice 4 | `Live`, `Live · <phase>`, `As of` and `Market closed` from observed Kite quotes and books in the lookup (§16).

§9: replace the slice 3 paragraph with: 'Implemented in slice 3 with proposed constants (rule `hist-daily-1`, frozen 2026-10-13T00:00:00+05:30, PLAN_SLICE3.md). Thresholds were chosen from session and episode counts before any outcome was computed. History never changes eligibility or rank.'

§11:
- Replace the Tick schedules bullet with: '- **Tick schedules.** Kite's instrument list is saved daily (MASTER.md). A list's tick applies to its whole calendar month, per NSE's reported monthly review, and never across a month boundary; a mid-month change is refused. HINDALCO's 2026 candles show its tick moving between ₹0.05 and ₹0.10 four times, always on a month's first trading day.'
- Prices from floats: append 'Daily bars (source-adjusted Kite candles) are not tick-checked: a float becomes the exact decimal of its shortest round-trip text, with at most 8 decimals and never rounded; anything else refuses that stock's candles. The tick-grid tolerance for quotes and depth is capped at the smaller of 1% of a tick and 0.5 paise.'
- Replace the Access and storage bullet with: "- **Access and storage.** NSE's website terms reportedly bar automated collection. Adapters use broker APIs on the account holder's own account. Kite's terms bar databases and permanent copies of API content, history included, unless Zerodha permits it, limit use to India, and bar passing content to third parties (documented, kite.trade/terms). On 12 Oct 2026 the user chose private Supabase storage. §14 keeps it minimal (daily bars of the universe, universe snapshots, a run log and computed history; never ticks, quotes or depth), private (RLS, secret key only, an Indian region recorded), acknowledged by the user, and deletable with one command. Written permission from Zerodha is not held (STATUS.md). Zerodha's docs recommend storing the instrument list."
- Append bullets:
  - Kite WebSocket: full mode only; integer paise; epoch seconds; `close` is the previous close and is not loaded.
  - Kite REST quote: `timestamp` is the book time; `last_trade_time` is the quote time; `average_price`, `indicative_close_price` and `total_imbalance_qty` are not loaded.
  - Futures units (Kite): declared `shares`; a value that is not a whole number of lots is refused.
  - Session phase: set by adapters at the book's exchange time.
  - Day candles: a same-evening candle is not final; the close is checked the next day.

New sections:
- §13 'Instrument master and universe': a pointer to MASTER.md and the 12 Oct numbers.
- §14 'Storage and daily bars':
  - an objects table (the 7 tables with their keys);
  - a constants table (from STORE and JOBS);
  - the commands;
  - a table under the heading '### Adapter error codes' with columns Code and Meaning: rows <a id="adp-<code>"></a>`<code>` | <meaning>, equal to ADAPTER_ERROR_CODES (STORE-15).
- §15 'Slice 3 history engine': the module table, the constants table from PROPOSED_COMPARISON, and the screen layout.
- §16 'Slice 4 live lookup':
  - the module table;
  - the constants (stream, REST, build, SSE);
  - the payload schema;
  - the LIVE_CODES table;
  - run with npm run live, then open http://127.0.0.1:4175/ui/live.html.

§12:
- Detail bullet: replace 'price chart and past comparisons unavailable until slices 3–4' with 'price chart unavailable; Past comparisons from the optional `history` input (a ComparisonResult or an Unavailable for HistoricalMatchSet), refused for another stock, another provenance or a time after `asOf`'.
- Add the module rows ui/sections.js, ui/history-render.js and ui/live-*.js.

SE-16 DATA_CONTRACT.md
- Line 3: Contract version `2`.
- Line 5: '… eighteen record types (those fifteen plus `Instrument`, `Quote` and `DailyBarSeries`) …'.
- Line 7: append '`ComparisonDefinition` is a rule, not data, and carries neither `sourceId` nor `provenance`.'
- LiquiditySnapshot row:
  - Optional fields: `sequence`, `sourceRef`, `sessionPhase`;
  - Timestamps: append '`sessionPhase` is the NSE phase at the exchange time.';
  - Limitations: replace the crossed-book sentence with 'A book with a session phase may cross only in pre_open, closing_auction or unknown; without a phase (fixtures) a crossed book is accepted.'
- InstrumentContext row:
  - Sources: `futures-eod`, `futures-quotes`, `instrument-master`;
  - Limitations: append 'Kite reports futures volume and open interest in underlying shares (inferred, undocumented); the live adapter declares shares and refuses non-lot multiples.'
- Instrument row Limitations: append 'Kite lists give no ISIN or series: series EQ is assumed for an equity a stock future names; futures use series FUTSTK (a Market X-Ray label). See MASTER.md.'
- Replace the four slice 3 rows and add DailyBarSeries. The required and optional cells must equal HISTORY_RECORD_FIELDS:
| `DailyBarSeries` | 3 | `daily-bars` | `id`, `instrument`, `interval`, `priceBasis`, `bars`, `availableAt`, `sourceId`, `provenance` | `adjustmentNote`, `excluded`, `sourceRef` | Bars are final from 08:00 IST on the next calendar day; `availableAt` (retrieval) is at or after that for the last bar. | 1–2,600 bars; `excluded` names dates left out (close differs, missing in source). | — | Kite day candles are adjusted by the source (reported) and never tick-checked. Not shown on screen. |
| `PriceVolumeEvent` | 3 | `daily-bars` | `id`, `instrument`, `sessionDate`, `sessionIndex`, `seriesFingerprint`, `calendarFingerprint`, `ruleVersion`, `observation`, `features`, `availableAt`, `sourceId`, `provenance` | `sourceRef` | From bars at or before the session; available from 08:00 IST the next day. | Features unavailable with a reason when inputs are missing. | Required. | Price and volume only until point-in-time depth exists. |
| `ComparisonDefinition` | 3 | `daily-bars` | `id`, `ruleVersion`, `status`, `priceBasis`, `flatBandPpm`, `volume`, `move`, `trend`, `episodes`, `horizons`, `selection`, `searchWindow`, `baseline`, `availableAt` | `note` | Frozen at `availableAt`, before any outcome is computed. | — | Required. | Thresholds stay proposed until validated. |
| `HistoricalMatchSet` | 3 | `daily-bars` | `id`, `instrument`, `cohort`, `ruleVersion`, `seriesFingerprint`, `calendarFingerprint`, `criteria`, `reference`, `searchWindow`, `episodes`, `counts`, `selected`, `asOf`, `availableAt`, `sourceId`, `provenance` | `sourceRef` | As of the reference session. | Sessions with data versus searched; found, matured and pending counts. | Required. | Last 5 is a subset of Last 10. Missing history means fewer examples, never relaxed criteria. Holds no prices or returns. |
| `EventOutcome` | 3 | `daily-bars` | `id`, `instrument`, `episodeId`, `seriesFingerprint`, `calendarFingerprint`, `priceBasis`, `flatBandPpm`, `reference`, `horizons`, `availableAt`, `sourceId`, `provenance` | `sourceRef` | Known from 08:00 IST after the last horizon session. | A missing session makes only its horizon unavailable. | Required. | Before costs; not trade results. Inaccessible to the matcher. |
- Sources intro: 'Connection status is `not_connected`, `synthetic` or `observed`. A candidate provider is `verified` once a real response was fetched on the account and its documented fields were checked (with the date), otherwise `unverified`. The table shows the fixture-mode registry; `npm run live` builds a live registry (SPEC.md §16).'
- Sources table: regenerate every row from sources.js, including the new futures-quotes row (DRIFT-5).
- Claims: Futures context sources become `futures-eod`, `futures-quotes`, `instrument-master`; Past comparisons records add `DailyBarSeries` and its sources become `daily-bars`.

SE-17 STATUS.md
- Contract version `2`.
- Add sections 'Instrument master and universe', 'Storage and daily bars (built; Supabase run pending user access)', 'Implemented in slice 3' and 'Implemented in slice 4', with commands and the real 12 Oct numbers.
- State that nothing on the demo screen is real, and that real history and live data appear in the live lookup.
- Source access: replace 'no provider is verified' with 'only the Kite instrument list is verified (12 Oct 2026)'; add the Supabase decision and the Kite storage caveat (written permission not held).
- Acceptance answer: still 'Not yet' (no gates, ranking or scan).
- Checks table: the new per-time-zone counts.
- Change log row `2`: 'Five history records (slice 3), optional `sessionPhase` on LiquiditySnapshot, policy key `latestFinalBarDate`, ten error codes, eleven reason codes, source `futures-quotes`.'
- Next step: the userActions in order, then the market-hours checklist.

SE-18 TODOS.md
- Slice 1b: probe/map.js reads the Kite lists (done); the F&O fallback is done; the master early-fetch item is satisfied by the validity rule.
- Slice 4 section: mark built.
- Follow-ups:
  - confirm CAS sub-phases;
  - what the WebSocket sends from 15:15 to 15:35;
  - indicative close as a record kind;
  - Kite exchange-time rounding;
  - uint32 volumes (IDEA, YESBANK);
  - flip quotes and depth to verified after the market-hours checklist;
  - flip daily-bars to verified after the 13 Oct close check;
  - Muhurat 8 Nov reads unknown.
- Slice 3 follow-ups:
  - window length 2 vs 3 years;
  - trend filter;
  - flat band;
  - ordinary-volume days;
  - maximum adverse or favourable move;
  - 'Full-session buckets are available no earlier than 16:00 IST; Kite day-candle volume is not the exchange total (12 Oct: 2,319,220 against 2,605,830; future 3,167,500 against 3,171,000); settle bucket meaning before any VolumeContext is built.'
- Storage:
  - ask Zerodha in writing;
  - move FINAL_AFTER once logs show no change;
  - restatement confirmation on a real split;
  - special sessions observed in HINDALCO bars: 2024-11-01 (0.092×), 2025-10-21 (0.089×), 2024-03-02 (0.121×), 2024-05-18 (0.091×), 2023-11-12 (0.06×); 2026-02-01 was a full Sunday session.

SE-19 README.md and HANDOFF.md
Add the commands kite:universe, storage:ack, storage:check, storage:purge, secret:set, bars:fetch, history and live, one line each. Add the file table entries adapters/storage, adapters/supabase, adapters/secrets, jobs, storage/migrations, ui/live.html and src history modules. In HANDOFF.md, mark next steps done and point to STATUS.md.

SE-20 Existing tests
- contract-drift:
  - DRIFT-1 is named 'eighteen types' and its expected list adds 'DailyBarSeries';
  - DRIFT-2 and DRIFT-3 use ['1','3'].includes(r['Implemented in slice']).
- sources:
  - SRC-1 is named 'only the synthetic fixture source is connected; every provider is unverified except the Kite instrument list';
  - SOURCE_IDS gains 'futures-quotes' at the end;
  - the loop asserts verification is 'verified' exactly for instrument-master/'Kite Connect instrument list';
  - new SRC-10: with only futures-quotes observed, connectionFor('futures') is observed, sourceConnectionFor('InstrumentContext') is observed, and availabilityText('futures','no_contract_in_source', reg) is 'Futures context unavailable · no contract in source'.
- ui-static:
  - UI-20 list: ['boot.js','copy.js','history-render.js','live-boot.js','live-copy.js','live-main.js','live-model.js','live-render.js','main.js','model.js','render.js','sections.js'];
  - UI-22 also asserts no file except main.js imports '../src/history-fixtures.js';
  - UI-26 also walks LIVE_COPY from '../ui/live-copy.js'.
- ui-model UI-4: the missing history line is 'Past comparisons · Unavailable · not loaded for this stock' with status 'Demo data'. Use a setup without FIXTURE_HISTORY or buildDetail without history.
- ui-fixtures UI-32: KIND gains history: 'HistoricalMatchSet'; 'exists' for history means FIXTURE_HISTORY[symbol] !== undefined, with main.js's history passed.
- fixtures FIX-9: also asserts that src/index.js neither imports nor re-exports history-fixtures.js.
- demo DEMO-1: the output names each FIXTURE_HISTORY symbol and contains 'Daily comparison · based on 08 Oct 2026', and never 'Live'.
- records: REC-31. state: STATE-23. display: DISP-27 (see the INTEGRATE tests).

SE-21 New test files: test/phase-records.test.js and test/history-wiring.test.js, as specified in INTEGRATE.

SE-22 examples/print-fixtures.js
After the setups, loop over FIXTURE_HISTORY and print symbol, view.status, view.found and each table's 'Median change' row, or view.missing, using comparisonView with FIXTURE_POLICY.

SE-23 ui/VERIFICATION.md
Add sections:
- 'Slice 3 history panel': 360 and 1440 px, 200% text, keyboard toggle of details, no console errors, no network requests.
- 'Slice 4 live lookup': CSP, same-origin requests only, stale-hint appears 3 s after the feed stops, keyboard search.
