# Package LIVEUI: ui/sections.js extraction and the ui/live.html stock lookup

Depends on: HISTORY

## Files owned (write only these)
- market-xray/ui/sections.js
- market-xray/ui/live.html
- market-xray/ui/live-boot.js
- market-xray/ui/live-main.js
- market-xray/ui/live-model.js
- market-xray/ui/live-render.js
- market-xray/ui/live-copy.js
- market-xray/ui/live.css
- market-xray/test/ui-sections.test.js
- market-xray/test/ui-live.test.js
- market-xray/test/_support/fake-live-dom.js

## Spec
PURPOSE
Two parts:
(1) Extract the slice 2 detail's evidence-section builders into ui/sections.js, with byte-identical output for setups, so model.js (at integration) and the live lookup share one implementation.
(2) Build ui/live.html. It shows observed records from the local live server (the LIVERUN payload): Now, Visible orders, Futures context, honest missing sections, and real Past comparisons through HISTORY's comparisonView and historyBody.
There is no fixture, no setup and no ranking. Edit only filesOwned; ui/model.js is rewired by INTEGRATE.

RUN TESTS (from market-xray/)
TZ=UTC node --test test/ui-sections.test.js test/ui-live.test.js
Repeat in the other two time zones.
Payload tests that need phases, failed_validation, futures-quotes or a HistoricalMatchSet Unavailable use { skip: !SOURCE_IDS.includes('futures-quotes') && 'needs INTEGRATE shared edits' }.

RULES (same as the ui/ static tests)
- Imports: only ./ siblings or ../src/<file>.js.
- No innerHTML or any HTML sink.
- No setTimeout, setInterval or performance.
- No href set in JS. The link to index.html is static in the HTML.
- No fixtures, SOURCE_REGISTRY or FIXTURE_ names.
- No clock reads.
- Text sizes in rem; nothing truncated.
- Copy strings must not contain any LABELS, TAGS, MISSING_LABELS, STATUS or TEXT value. In particular, avoid the words 'Live', 'Now' and 'Unavailable' inside copy.

1. ui/sections.js
Copy these functions verbatim from ui/model.js, with signatures unchanged:
- joinSegments, segmentText, evidenceOf, notLoaded, versionsFor, stateCtx, statusFor, nonCurrentStateText, missingText;
- primaryRecord, pick, nowBlock;
- latestReports, kindForSection, titleFor, missingSection;
- ordersSection, zonesSection, reportedSection, tradedSection, lineSection.
The first parameter is a setup-like context {evidence, related, provenance, primary: {recordId, selector?} | null}. A SetupCandidate is a valid context.
The only behaviour changes:
- primaryRecord(ctx) returns undefined when ctx.primary is null;
- pick() and ordersSection() handle an undefined primary (no marker, no selector);
- kindForSection gains history: 'HistoricalMatchSet'.
The env is {asOf, asOfMs, policy, registry}.
Also export buildEvidenceSections(ctx, env) -> [ordersSection, zonesSection, reportedSection, tradedSection, lineSection('volume','VolumeContext'), lineSection('futures','InstrumentContext')].
Imports: as model.js ('../src/index.js', '../src/text.js', './copy.js').

2. ui/live-copy.js
LIVE_COPY (frozen interface words):
- notice: 'Stock lookup only · no setups: qualification rules and the scan are not built · nothing is ranked'
- searchLabel: 'Look up a stock'
- searchPlaceholder: 'Ticker'
- show: 'Show'
- pick: 'Type a ticker from the watched list to see its price and order book.'
- notWatched(q) -> '“<q>” is not in the watched list of stocks with stock futures'
- feed:
  - idle: 'Kite stream not started'
  - connecting: 'Kite stream connecting'
  - open(t): 'Kite stream connected · last message <t>'
  - waiting(a, t): 'Kite stream reconnecting · attempt <a> at <t>'
  - failed: 'Kite stream stopped after repeated failures · restart npm run live'
  - stopped: 'Kite stream stopped'
  - restOnly: 'Kite stream off · prices from periodic quote requests'
  - sessionExpired: 'Kite session expired · run npm run kite:login, then restart npm run live'
  - serverLost: 'Local server not reachable · is npm run live still running?'
  - universeOutdated: 'Watched list is from another day · restart npm run live after npm run kite:universe'
- day:
  - session: 'Trading day: trades seen today'
  - closed: 'Market day closed'
  - unknown: 'Trading day not confirmed: too few trades seen today'
- clockSkew(s): 'This computer's clock differs from Kite's by about <s> s; order books stamped after their arrival are rejected'
- coverageSummary(w, p, e): '<w> stocks watched · <p> with a current price · <e> excluded'
- checkLine(what, code, field): '<what> · rejected by the record check: <code>[ at <field>]'
- moreExcluded(n): '<n> more not listed'
- storageNote: 'Prices and orders on this page are not stored: they stay in memory while npm run live runs.'
- futuresUnitsNote: 'Futures quantities are in underlying shares, as Kite reports them (inferred from lot multiples).'
- staleHint(t): 'Not updated since <t>'
- demoLink: 'Open the demo screen'
- buildError(code): 'The lookup could not be built from the local server's data (<code>). Run npm test and check the npm run live terminal.'

3. ui/live-model.js (no DOM, no clock)
LIVE_PAYLOAD_VERSION = 1

readLivePayload(json) -> {asOf, asOfMs, registry, policy, feed, universe, stock}
- Keys allowed: v, asOf, registry, policy, feed, universe, stock. Any other key -> unknown_ctx_key.
- v other than 1 -> bad_enum.
- registry.mode must be 'live' -> registry = makeSourceRegistry({mode:'live', connections}).
- Every record is revived with reviveRecord. A synthetic record -> bad_enum.
- A record for another symbol (Quote.instrument, LiquiditySnapshot.instrument, InstrumentContext.stock) -> instrument_mismatch.
- Allowed missingKind values: Quote, LiquiditySnapshot, InstrumentContext, plus HistoricalMatchSet for history.
- history: kind 'ComparisonResult' goes through reviveComparisonResult (src/comparison.js); otherwise reviveRecord. Observed only; another instrument -> instrument_mismatch.
- A wrong type -> bad_type.

buildLiveView(payload) -> deep-frozen view
- ctx = {evidence: records, related: [], provenance:'observed', primary: null}
- env = {asOf, asOfMs, policy, registry}
- header:
  - when: '<date> · <HH:MM:SS> IST'
  - feed: the feed line
  - day: the day line
  - clock: the skew line or null
  - outdated: the universeOutdated line or null
- notice
- coverage: {summary, lines (up to 20 checkLines, then moreExcluded), storage, units}
- stock: null | the following
  - symbol
  - now: nowBlock(ctx, env) plus status = statusParts(quote).status, or the missing state
  - sections: buildEvidenceSections(ctx, env), the same six
  - history:
    - an ok ComparisonResult -> {key:'history', title:'Past comparisons' via titleFor, status, history: comparisonView(...)};
    - an unavailable result -> missing: view.missing;
    - an Unavailable value -> missingSection('history', ctx, env, [value]).
  - chart: {missing: 'Unavailable · no bar data loaded'}, built from text.js TEXT.unavailable and COPY.chartReason
  - qualification: COPY.realWords.qualification
  - checks: checkLines
  - Every status that equals 'Live' or starts with 'Live · ' is paired with staleHint(<asOf HH:MM:SS>).
Sell rows read high to low, as in slice 2.

4. ui/live-render.js (createElement and textContent only)
- renderLive(doc, view)
- renderUniverse(doc, symbols): fills datalist#symbols with option values via the .value property, not setAttribute.
- renderMessage(doc, text)
- renderServerLost(doc)
- For each status chip of a Live status, append a sibling span.stale-hint with the staleHint text.
- History renders through historyBody from './history-render.js'.

5. ui/live-main.js (wiring)
- Sets doc.documentElement.dataset.boot = 'started'.
- fetch('/api/universe') -> renderUniverse.
- The input listens for keydown Enter, plus the button click.
- A symbol not in the list shows notWatched.
- Otherwise: close the previous EventSource, then new EventSource('/api/events?symbol=' + encodeURIComponent(sym)).
- On 'stock' events: buildLiveView(readLivePayload(JSON.parse(data))) then renderLive.
- On error with readyState CLOSED: renderServerLost.
- Build errors show LIVE_COPY.buildError(code).
- No timers.

6. ui/live-boot.js
A classic script. If boot never started, it shows: 'The lookup could not load. From market-xray/, run npm run live and open http://127.0.0.1:4175/ui/live.html. The browser console names any other error.'

7. ui/live.html
- html lang en-IN.
- CSP meta exactly: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'
- Links styles.css, then live.css; icon.svg.
- Scripts: live-boot.js (defer) and the module live-main.js. No inline code, styles or handlers. No form.
- Body ids: feed-status, notice, load-error (role alert, hidden), page (aria-busy true), search-input (type search, list symbols, maxlength 40, disabled), symbols (datalist), show-button, coverage-body, stock.
- A static link: <a class="demo-link" href="index.html">Open the demo screen</a>.
- No digits before render.

8. ui/live.css
- Layout using rem only.
- .stale-hint { visibility: hidden; animation: mx-reveal 0s 3s forwards; }
- @keyframes mx-reveal { to { visibility: visible; } }
- No px font sizes; no text-overflow, line-clamp or nowrap.

TEST SUPPORT test/_support/fake-live-dom.js
FakeLiveDocument extends FakeDocument from ./fake-dom.js. Its byId map is rebuilt from ui/live.html ids with the same regex.

## Tests
- test/ui-sections.test.js: UI-42 for every fixture candidate, buildEvidenceSections(setup, env) deep-equals buildDetail(setup, env).sections for keys orders, zones, reported, traded, volume and futures, and nowBlock(setup, env) deep-equals buildDetail(...).now (env built as model.js readInput does).
- UI-43 a live context (primary null, provenance observed, a live registry) with an observed quote, book and futures context builds orders and futures sections from them, and missing lines for the zones, reported, traded and volume kinds; no string contains 'Demo data'.
- test/ui-live.test.js: UI-44 live.html: exact CSP with connect-src 'self'; scripts are exactly live-boot.js (defer) and module live-main.js; no inline code, style or handler; no form; one relative href index.html; no digits before render; live.css has rem sizes only, nothing truncated, and the .stale-hint reveal rule.
- UI-45 readLivePayload refuses a synthetic record or a fixture registry (bad_enum), an unknown key (unknown_ctx_key), v 2 (bad_enum), and a TATASTEEL quote in a HINDALCO payload (instrument_mismatch).
- UI-46 statuses: a current quote and a continuous book read 'Live'; a 61 s old book reads 'Stale · as of …'; a record newer than asOf reads 'Unavailable · not yet available at this time'. After integration a closed-phase book reads 'Market closed · as of …' and an unknown-phase book 'As of …'. No 'Demo data' anywhere.
- UI-47 missing kinds: an excluded book reads 'Visible orders · Unavailable · failed the record check' plus its check line; the zones, reported, traded and volume sections carry their reasons.
- UI-48 the notice always equals LIVE_COPY.notice; when reads '13 Oct 2026 · 11:02:05 IST'; feed wording for every stream state; day lines; coverage reads '213 stocks watched · 211 with a current price · 2 excluded'.
- UI-49 renderLive with FakeLiveDocument uses textContent only; sell rows run high to low with at most 5 per side; 'not given' for missing counts; every Live status chip has a .stale-hint sibling reading 'Not updated since <time>'.
- UI-50 live-main.js imports no fixtures and names no SOURCE_REGISTRY or FIXTURE_; its URL strings start with /api/; it uses no timers; the view is deep-frozen and built under withDateGuard; ui/sections.js, live-*.js and live-copy.js pass violations() with the ui import rule and the DOM-safety token checks.
- UI-51 history in the lookup: an ok ComparisonResult payload renders the same historyBody text as historyBody(comparisonView(result)); after integration an Unavailable history reads 'Past comparisons · Unavailable · source not connected' or '… · not loaded for this stock'.
- UI-52 no LIVE_COPY string contains a LABELS, TAGS, MISSING_LABELS, STATUS or TEXT value, or the word 'institutional'.

## Shared edits this package needs (INTEGRATE applies them; do NOT apply)
SE-8 ui/model.js imports the moved functions from ./sections.js (exact list in sharedEditsMerged); SE-20 UI-20 file list and UI-26 extension; SE-23 VERIFICATION.md live page checks.
