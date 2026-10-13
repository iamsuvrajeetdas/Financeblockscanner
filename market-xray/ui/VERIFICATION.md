# Slice 2 screen, history panel and live lookup — verification

Run 12 October 2026 against `npm run ui` (Python 3.9 `http.server` on 127.0.0.1:4174) in Chrome: the Claude desktop browser pane and headless Chrome over the DevTools protocol. Synthetic fixtures only, at `FIXTURE_AS_OF` (09 Oct 2026 10:45:00 IST). These checks cover this screen; they say nothing about market data, which is not connected.

## Automated (`npm test`)

230 tests pass under UTC, America/New_York and America/St_Johns. The 39 slice 2 tests:

- `test/ui-model.test.js` (UI-1 to UI-19, UI-27 to UI-29 and UI-38, test builders only): statuses, exact levels, the five-a-side cap, search, missing evidence, section vocabulary, units, corrections and withdrawals (including after the setup was built), level sorting and liveness, the order book, stale and expired primaries, links, demo wording, consistent record choice, duplicate ids, revived setups, freezing, the clock guard and input errors.
- `test/ui-static.test.js` (UI-20 to UI-26): portability, no HTML or code sinks (including aliased `document`, `*HTMLUnsafe`, `setAttributeNS`, `href` by name and `Object.assign`), one place that sets links, CSP, the loading skeleton, local fonts, no truncation, and copy that holds no evidence wording.
- `test/ui-fixtures.test.js` (UI-30 to UI-37): the fixture screen row by row; the rendered page on a fake document, whose HTML-parsing calls throw; "not loaded" only where no fixture exists; chart-only; and details that match their rows.

## Browser checks

| Check | Result |
|---|---|
| Widths 360, 390, 768, 1024, 1440 px | No horizontal scroll at any width (`scrollWidth` equals the viewport). Two columns from 900 px; stacked lists with Both / Buying / Selling buttons below it. |
| Primary level size | 24 px at 768 px and wider, 20 px at 390 and 360 px. No level, evidence line, status or Now price is clipped. |
| 200% text (root font size doubled) at 390 px | Reflows with no overflow after the focus buttons were allowed to wrap (they overflowed to 493 px before the fix). |
| Tap targets | Search, focus buttons, coverage toggle and Close are at least 44 px. Each ticker button stretches over its whole row (206 px or more), so the row is the target. |
| Keyboard | Tab reaches search, the coverage toggle, the focus buttons and each row. Enter on a row opens the modal dialog, named by the ticker, with focus on Close. Escape closes it and returns focus to the same row. A backdrop click also closes it. |
| Search | Typing `inf` leaves INFY on the selling side, and the buying side reads `No demo setups match “INF”` with a Clear search button. Clear search restores all six rows and focuses the search box. |
| Phone focus buttons | Selling hides the buying list and sets `aria-pressed`. |
| Fonts | All five local fonts load (Archivo 400 and 600, IBM Plex Mono 400 and 500, Barlow Condensed 700). |
| CSP and Trusted Types | No violations on a fresh load. Assigning `innerHTML` throws `TypeError` (Trusted Types enforced). Every request goes to 127.0.0.1. |
| Console | Empty on a fresh load and after opening details. |
| Loading and failure | The page ships skeleton rows with no digits. Opened as a `file://` page, it replaces them with a visible error naming `npm run ui` (headless Chrome DOM dump). |
| Demo marking | Every row status and every detail starts with `Demo data`, and the header and the always-visible notice say demo, not qualified, not ranked, no scan. No `Live` anywhere. |

Not run: Safari and Firefox (Trusted Types is a Chrome feature; other browsers ignore the directive), a screen reader, and browser text zoom, which was approximated by doubling the root font size. A fixture that throws at import shows the generic load error; the build-error path in `main.js` (a `ContractError` while rendering) has no browser check.

## Code review

An adversarial review of the built code found 12 defects, each reproduced with a script; all are fixed and covered by tests.

- **High (fixed):** a report corrected or withdrawn after its setup was built could stay the row's primary level. The screen now refuses it (`invalid_primary`, UI-18).
- **Medium (fixed):**
  - a revived setup listed its current version again among its earlier versions (UI-38);
  - the row's volume ratio had no time, so yesterday's could read as today's; it now says `as of` (UI-30);
  - demo wording followed the registry mode instead of the setups (UI-19);
  - the row and the detail could show different records of the same kind (UI-27).
- **Low (fixed):**
  - blank order-count cells;
  - static-scan gaps (UI-21, PORT-1);
  - DOM ids built from data, and duplicate setup ids;
  - search text with unsafe characters, and its length cap applied before upper-casing (UI-28);
  - the live status line redrawn on every keystroke, and missing spaces (UI-29);
  - the primary in the levels list highlighted brighter than its liveness, and unranked rows in an ordered list;
  - two SPEC.md claims.

## Screenshots

In `screenshots/`, taken at 1× by headless Chrome: `desktop-1440.png`, `tablet-768.png`, `phone-390.png`, `phone-390-text-200.png`, `detail-1440-hindalco.png`, `detail-390-tatasteel.png`.

## Slice 3 history panel

The detail's Past comparisons section (`ui/history-render.js`, from `comparisonView`) on the synthetic demo history. Automated: UI-39 to UI-41 (`test/ui-history.test.js`) and UI-53 to UI-56 (`test/history-wiring.test.js`) render every panel state on the fake document: the HINDALCO full panel, TATASTEEL with 3 episodes, HDFCBANK partial with an insufficient baseline, ITC with none comparable, JSWSTEEL unavailable and INFY not loaded, with `textContent` only and no `Live`.

Browser checks, **not yet run** (no server was started during the build):

| Check | Result |
|---|---|
| Widths 360 and 1440 px: tables fit, no horizontal scroll | not run |
| 200% text at 390 px | not run |
| Keyboard: the `Dated examples and matching rules` disclosure opens and closes with Enter and Space | not run |
| Console empty after opening each demo detail | not run |
| No network requests beyond the page's own files | not run |

## Slice 4 live lookup

`ui/live.html` against `npm run live` on 127.0.0.1:4175. Automated: UI-42 to UI-52 (`test/ui-sections.test.js`, `test/ui-live.test.js`) and SERVE-1 to SERVE-10 cover the payload revival, statuses by phase, exclusions, the CSP, the stale hint and the server's Host, Origin and Sec-Fetch-Site checks, with a fake DOM and a test server on an ephemeral 127.0.0.1 port.

Browser checks, **not yet run** (they need the Kite session and `npm run live`):

| Check | Result |
|---|---|
| CSP: no violations; `connect-src 'self'` only | not run |
| Network: same-origin requests only (DevTools) | not run |
| The `Not updated since <time>` hint appears 3 s after the feed stops | not run |
| Keyboard search: type a ticker, Enter shows the stock; an unwatched ticker says so | not run |
| Statuses after hours (`Market closed · as of …` or `Stale`) and in market hours (`Live`, `Live · <phase>`) | not run |

