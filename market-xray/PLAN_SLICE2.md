# Market X-Ray — Slice 2: price-first UI on typed fixtures

12 October 2026 · Plan for the second local slice. Fixture-only, read-only, no network calls beyond the local page, no LLM calls, no dependencies. Modelled on `PLAN_SLICE1.md`; where this plan and `SPEC.md` differ, `SPEC.md` wins for signatures.

## Context

Slice 1 built the evidence contract: typed, validated, frozen records with wording from one module (`src/display.js`, `src/text.js`). Slice 1b researched sources; no real rows are loaded. `orderflow-ui/` is the FIELD v3 prototype on untyped synthetic data, and `orderflow-ui/DESIGN.md` is the reviewed target screen. HANDOFF.md makes slice 2 the first unblocked step.

## Goal

A first screen a person can read in seconds: stock, current price, the exact important level, what kind of evidence that level is, and how fresh it is. Everything shown comes from slice 1 records through slice 1 display functions, so the screen cannot relabel one evidence type as another, cannot show a zero for missing data, and cannot hide that the data is synthetic.

## Deliverables

1. `market-xray/ui/index.html`, `ui/styles.css`: one page following DESIGN.md §3, §4, §8 and §9. Static skeleton rows ship in the HTML (the Loading state) and contain no prices or digits. A strict Content-Security-Policy meta tag: `default-src 'none'`, scripts, styles and fonts from `'self'` only, `connect-src 'none'`, no inline script or style.
2. `market-xray/ui/model.js`: pure, browser-portable view model. `buildScreen(input)` and `buildDetail(setup, ctx)` turn `SetupCandidate` records into frozen plain objects of display strings. No DOM, no clock, relative imports only. All evidence wording comes from `evidenceLabel`, `evidenceParts`/`evidenceLine`, `displayStatus`/`statusParts`, `formatLevel` and `availabilityText`.
3. `market-xray/ui/copy.js`: interface words that are not evidence wording (headings, buttons, empty states, section titles, source display names). Evidence wording stays in `src/text.js`.
4. `market-xray/ui/render.js`: builds DOM from the view model with `createElement` and `textContent` only. `ui/main.js`: imports the fixtures, wires search, focus buttons and the detail dialog.
5. `market-xray/ui/fonts/`: Archivo 400 and 600, IBM Plex Mono 400 and 500, Barlow Condensed 700, with their licences, copied from `orderflow-ui/assets/`.
6. `npm run ui`: serves `market-xray/` on `127.0.0.1:4174` with Python's built-in server (the README already uses it for the prototype); open `/ui/`.
7. Fixtures (`src/fixtures.js`), additions only: buying setups for HDFCBANK (chart-zone primary, corrected report in evidence), ITC (chart-zone primary, depth and reports unavailable: the chart-only case) and JSWSTEEL (bid at upper circuit, empty ask side); a selling setup for INFY (ask level on a truncated side: the partial case). Volume profiles join the HINDALCO, TATASTEEL and INFY setups' evidence. Explicit `Unavailable` values where a demo stock has no record of a kind.
8. One new reason code, `not_loaded` ("not loaded for this stock"), for an evidence kind absent from a setup's evidence. The view model never invents a "source answered" reason.
9. Tests: `test/ui-model.test.js` (builders only, no fixtures), `test/ui-fixtures.test.js` (the full fixture screen), `test/ui-static.test.js` (DOM-safety and CSP scans of `ui/`).
10. `ui/VERIFICATION.md`: browser checks at 360, 390, 768, 1024 and 1440 px, 200% text zoom, keyboard and dialog behaviour, console and network, with headless-Chrome screenshots saved under `ui/screenshots/`.
11. Docs: SPEC.md §1 gains a `UI` rule row; STATUS.md, README.md, HANDOFF.md, TODOS.md and DESIGN.md's status line are updated; STATUS.md records the answer to the acceptance question.

## Screen

```text
MARKET X-RAY                                   [Demo data] 09 Oct 2026 · 10:45:00 IST
Demo setups · not qualified · not ranked · no scan run
[Search stock]                                  Demo set · 6 setups · not ranked ▸

↑ BUYING · 4 DEMO SETUPS                        ↓ SELLING · 2 DEMO SETUPS
HINDALCO                  Now ₹689.80           TATASTEEL                  Now ₹159.20
                          as of 10:44:58                                   as of 10:44:58
BUY ORDERS                                      REPORTED SELL
₹686.40                                         ₹161.70            (muted: historical)
Visible · 24,000 shares · as of 10:44:50        Reported · Example Pension Trust (synthetic) · institutional
[Demo data]                                       per Example classification list (synthetic) · 08 Oct 2026 · published same day
Volume 2.8× usual                               [Demo data · Historical · 08 Oct 2026]
                                                Volume · Stale · as of 07 Oct 15:30:00

SECTORS  Sector context · Unavailable · not built yet
```

- **Row:** ticker; `Now` price and time from the setup's `Quote` (its stale or unavailable state shown beside it, never a blank or zero); the primary record's label; the exact level from `formatLevel(setup.primaryLevel)` as the largest number, styled by liveness; its evidence line; its `displayStatus` directly under the line; `Chart data only` when it applies; a volume line from the setup's `VolumeContext`: the ratio only while that context is current, otherwise its state (amendments A4, A5).
- **Header:** small wordmark, `Demo data` whenever the registry is in fixture mode, the as-of date and time. A coverage disclosure lists every source with its connection status from the registry, says the lists are not ranked and that no qualification rules exist yet.
- **Lists:** two independent sides, each capped at five by the model, in fixture order, headed `<n> demo setups`. No capacity wording (amendment A4). Search narrows both sides by ticker before the cap; no match shows `No demo setups match "<query>"` and a clear-search button. Below 900 px the lists stack and Both / Buying / Selling focus buttons appear.
- **Detail dialog** (native `<dialog>`, named by the ticker, Escape and close button return focus to the row): the same primary level, label, line and status as the row; `Levels on this stock`, every priced record sorted by exact price with its own label and the primary marked; Visible orders (both sides, price, quantity, orders, coverage per side); Chart zones; Reported activity (each event at its latest version, superseded and withdrawn versions named as such, source link); Traded volume (bins with quantities, method, window, covered/total); Volume; Futures context; Past comparisons (`Unavailable · history engine not built yet`); Price chart (`Unavailable · no bar data loaded`); Qualification (`Not evaluated · demo setups have no qualification rules yet`). Every missing section says why.

## Rules the tests must enforce (`UI-` prefix)

- Every row and detail shows `displayStatus` of its primary record; in fixture mode every status and the header read `Demo data`, and no string in any screen or detail model contains `Live`.
- A row's level, label, line and status equal the slice 1 functions' output for its primary record, and the detail's primary block deep-equals the row's.
- The model composes no evidence wording of its own: every evidence string it emits is produced by a slice 1 display function.
- Missing evidence reads `Unavailable · <reason>` or the `availabilityText` wording; no model string is `0`, `0×`, `₹0`, `NaN`, `undefined` or `null`.
- A chart-zone section never contains orders, reported or institutional wording; a visible-orders section never contains reported or institutional wording; a traded-volume section never contains `orders` or `Visible`.
- Futures volume and open interest keep `contracts`; profile bins sum to the covered quantity shown; no total mixes shares and contracts.
- A reported level keeps `weighted average` or `trade or weighted average` wording, its event date and its publication lag; a superseded version is never primary; a withdrawn report appears only as `Withdrawn by source`.
- Each side holds at most five rows, sides are independent, search applies before the cap, and the counts shown equal the rows shown.
- `ui/` JavaScript never uses `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser`, `createContextualFragment`, `eval`, `Function` or string timers; never reads the clock; imports only relative `./` or `../src/` paths. `index.html` has the CSP, no inline script or style, no external URL, and skeleton rows with no digits or `₹`.
- `buildScreen` and `buildDetail` run under the clock guard, return frozen output and are deterministic.

## Not in this slice

Qualification gates, ranking, distance-to-level, sector data and the sector selector, the history engine and its outcomes, a bar chart, live data or adapters, saves, settings, background monitoring, deployment, purchases and trading. Fewer than five, No matches and Outside shortlist are slice 5 states; this slice shows honest counts and a search no-match line only.

## Decisions taken by default (override any)

| Id | Decision | Default |
|---|---|---|
| s2-d1 | Where the new UI lives | `market-xray/ui/`; `orderflow-ui/` stays as the FIELD v3 reference, untouched except DESIGN.md's status line |
| s2-d2 | Fonts | Copy five font files and three licences into `ui/fonts/` |
| s2-d3 | Local server | `python3 -m http.server` on 127.0.0.1 via `npm run ui`; no Node server code |
| s2-d4 | Sectors | No selector; the strip reads unavailable until sector records exist (slice 5) |
| s2-d5 | Reason line | From the setup's `VolumeContext` only; placeholder reason codes are not shown as reasons |
| s2-d6 | Order | Fixture order, labelled not ranked; the model still caps each side at five |
| s2-d7 | Price chart | Deferred (no bar records); detail shows an exact-price `Levels on this stock` list instead, sorted with `comparePrice`, no floats |
| s2-d8 | Missing kinds | New reason code `not_loaded`; fixtures carry explicit `Unavailable` values where the demo means "the source answered" |

## Acceptance

- `npm test` passes under UTC, New York and St John's with the new tests; no test is removed or weakened.
- `npm run ui` serves the page, and `ui/VERIFICATION.md` records the browser checks with screenshots.
- A new user can name each row's stock, current price, exact level and evidence type without opening the detail.
- Selecting a row shows the exact same typed level in the detail.
- STATUS.md answers "Would I use this over my broker app plus a free bulk-deal screen?" honestly for synthetic data and names what real data would change.
- No file outside `market-xray/`, DESIGN.md's status line and the repository README/HANDOFF is modified.

## Review amendments

An adversarial review of this plan (12 October 2026) returned 15 amendments; the later text here wins over the sections above. Accepted:

- **A1 Wording sources.** The rule "the model composes no evidence wording" was false as written. Replaced by: evidence strings are slice 1 function outputs, or one `evidenceParts` call's label and segments joined with ` · `; prices, quantities and counts are formatted only by `src/text.js`; evidence sections are titled with `MISSING_LABELS`; `ui/copy.js` holds no label, tag, status or `institutional` wording (UI-2, UI-26).
- **A2 `not_loaded`.** Built with the setup's provenance, so it shows `Demo data`; `source not connected` instead when no source for the kind is connected; never passed a selector; `availabilityText` only where SPEC.md defines wording for the kind and reason. DISP-26 checks every reason code has wording.
- **A3 Fixtures.** TATASTEEL also carries its stale snapshot, stale volume, estimated profile and missing futures; HINDALCO its exact profile. UI-32 checks "not loaded" appears only where no fixture exists.
- **A4 Not qualified.** An always-visible notice: `Demo setups · not qualified · not ranked · no scan run`. Headings count demo setups. No capacity wording; fewer than five stays a slice 5 state. No "strong setups" or "big money" copy.
- **A5 Row layout.** The primary's status sits directly under its evidence line. A volume ratio shows on the row only while its context is current; a stale or partial one shows its state, and the ratio stays in the detail.
- **A6 Liveness.** The level is styled by liveness (book observation solid, chart estimate dotted underline, historical report muted); nothing is truncated (UI-24); the row shows the quote's time.
- **A7 Levels list.** Now, the primary, each zone and each report at its latest version; withdrawn reports and non-primary book levels add none; sorted by the top of each level, then its bottom, then Now, book, zone, report; each entry labelled, the primary marked in words.
- **A8 Chart-only.** `Chart data only` on the row when a zone is the primary and there is no order-book or reported record (only ITC). Synthetic absences carry a `Demo data` chip in the detail.
- **A9 Render test.** A fake document whose HTML-parsing calls throw; UI-31 and UI-34 check each rendered row and detail.
- **A10 CSP.** Trusted Types required; the CSP meta comes first; a local `icon.svg`; no form; the Close button is a plain button.
- **A11 Failure.** `ui/boot.js` replaces the skeleton with a visible error if the modules never start; the skeleton says `Loading demo data`.
- **A12–A14 Inputs, links, scans.** Related versions are restricted to each report's own chain; only `main.js` imports fixtures; one function sets links; the static scan also bans `performance`, timers and strings naming HTML sinks; the zero check matches whole values.
- **A15 Coverage.** Builder tests cover a stale and a missing quote, a stale book primary, an expired zone primary, a withdrawn report, more than five a side and a search with no match.

Changed from the review's proposal: A5 shows the volume context's state text rather than its full status, because the row's status already says `Demo data`. A11 keeps one module graph and a classic `boot.js` check rather than a dynamic `import()`, because Trusted Types blocks setting a script's `src` and the portability scan bans dynamic import. A12 allows a setup built before the screen time (states are judged at the screen time) and refuses one built after it.

## Code review record

The built code had a second adversarial review (12 findings, all reproduced, all fixed); see `ui/VERIFICATION.md`. The largest: a reported primary corrected or withdrawn after the setup was built kept its old price on the row. Now it is refused at the screen time.

## Acceptance result

Met: tests in three time zones, the browser checks in `ui/VERIFICATION.md`, row readability without the detail, and the same typed level in row and detail. Not met by design, deferred with their slice: only-qualified setups and ranking (slice 5), sector scope and the sector strip (slice 5), off-screen promotion and "outside current top five" (slice 5), past comparisons (slice 3), live data and the price chart (slice 4).

