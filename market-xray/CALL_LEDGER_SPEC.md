# Market X-Ray — Daily call ledger and swing paper returns

**Status:** design specification only (not implemented).  
**Date:** 13 October 2026.  
**Build this attaches to:** `market-xray` **0.1.0**, SPEC contract **v2**, git tip of `main` at design time (`eafe660` lineage: slices 1–4 integrated). Slice **5** (qualify → rank → shortlist) is **not** built; call *generation* therefore depends on that scan, while storage, EOD settlement and return math can be specified and tested against fixtures now.

**Filled inputs**

| Placeholder | Value used in this design |
|---|---|
| Build version | `market-xray@0.1.0`, SPEC contract `2`, slices 1–4 present; slice 5 absent |
| Data source | Kite Connect final **daily bars** (and sealed F&O-stock **universe**) for settlement; planned **`ScanSnapshot`** shortlist (slice 5) for call generation; live quotes/depth never settle P&L |
| Swing parameters | Rule family `call-swing-1` (proposed): equal rupee notional per open call; max hold **5** trading sessions; exit on opposite sealed call, horizon end, or delist/unavailable bar; entry/exit marks = **session close** of the seal day / exit day; costs = **0** until an explicit friction table is versioned |

This document does **not** claim a trading edge. It defines a transparent, reproducible paper ledger of scanner calls so correctness and cumulative return can be audited after each trading day.

---

## 1. Purpose

Keep Market X-Ray’s evidence-first scanner honest over time by answering four questions every session:

1. What **buy** and **sell** calls did the sealed shortlist make today?
2. For each matured call, was the **direction correct** over its hold?
3. What was the **rupee P&L** and **percent return** of that call?
4. If every sealed call were followed with the declared sizing rule, what is the **cumulative equity return %**?

This is **swing-session** accounting (multi-day holds), updated **once per trading day after bars are final**, and runs continuously via the existing morning/EOD job pattern—no manual journal entry for the paper book.

### 1.1 Distinct from slice 3 history

| | Slice 3 `hist-daily-1` | Call ledger `call-swing-1` |
|---|---|---|
| Question | After *similar past* episodes on this stock, what close-to-close moves followed? | If I *followed today’s sealed shortlist* as paper swings, what happened? |
| Unit | Comparable episodes / horizons 1,3,5 | One call → one position → equity path |
| Ranking impact | Never changes eligibility or rank | Never changes eligibility or rank |
| Correctness | Not scored as win/loss | Explicit correct / incorrect / flat |

History stays descriptive. The ledger is a separate, versioned paper book.

---

## 2. Integration (non-disruptive)

```mermaid
flowchart TB
  subgraph existing [Unchanged slices 1 to 4]
    Ev[Evidence core]
    Live[Live Kite lookup]
    Bars[bars:fetch daily bars]
    Hist[history job]
    Store[(local or Supabase store)]
  end
  subgraph new [Call ledger package]
    Scan[Slice 5 ScanSnapshot]
    Seal[calls:seal]
    Eod[calls:eod]
    Ledger[(call tables)]
    Ui[Call ledger UI panel]
  end
  Bars --> Store
  Store --> Hist
  Scan --> Seal
  Seal --> Ledger
  Bars --> Eod
  Ledger --> Eod
  Eod --> Ledger
  Ledger --> Ui
  Ev -.-> Scan
```

**Rules**

- Do **not** change record constructors, history matching, live WebSocket paths, or demo UI semantics.
- New code lives under `src/call-*.js`, `jobs/calls-*.js`, `storage/migrations/002_call_ledger.sql`, and optional `ui/calls-*`.
- New npm scripts: `calls:seal`, `calls:eod`, `calls:show` (read-only).
- STORE inventory grows only by append-only call tables; `storage:purge` deletes them with the rest when `--yes` is used.
- Zero LLM calls in seal, settlement, or return math.

Until slice 5 exists, `calls:seal` may ingest a **fixture** or **operator JSON** shortlist with provenance `synthetic` / `manual`, so EOD math and UI can ship without claiming live scanner calls.

---

## 3. Data model

### 3.1 Swing parameters (`CallPolicy`)

Versioned, deep-frozen; append-only `CALL_RULE_VERSIONS` like history.

| Field | `call-swing-1` proposed | Meaning |
|---|---|---|
| `ruleVersion` | `call-swing-1` | Ledger formula id |
| `freezeAt` | TBD before first live seal | Instant after which constants may not silently change |
| `maxHoldSessions` | `5` | Force exit after N trading sessions (entry day = session 0) |
| `entryMark` | `session_close` | Price used to open |
| `exitMark` | `session_close` | Price used to close |
| `sizing` | `equal_notional` | Each new call risks the same rupee notional of **current equity** or of **initial equity** (see §5) |
| `notionalMode` | `fixed_initial` | Default: each call uses `initialEquity / maxConcurrent` or a fixed `notionalRupees` |
| `notionalRupees` | `100_000` | Paper capital allocated per open call when `fixed_initial` |
| `initialEquityRupees` | `1_000_000` | Starting paper book |
| `maxConcurrent` | `10` | Cap open buying+selling calls (aligns with 5+5 shortlist) |
| `flatBandPpm` | `2500` | ±0.25% treated as flat for correctness |
| `sideConvention` | `buying=long`, `selling=short` | Matches slice 2/5 wording |
| `costs` | `none` | Friction table deferred; wording must say “before costs” |
| `oppositeCloses` | `true` | A sealed opposite-side call on the same symbol closes the open position |

### 3.2 `DailyCall` (one shortlist line sealed for a session)

| Field | Type | Notes |
|---|---|---|
| `id` | string | Stable: `call-<sessionDate>-<side>-<symbol>-<ruleVersion>` |
| `sessionDate` | `YYYY-MM-DD` IST | Seal day |
| `symbol` | string | NSE equity tradingsymbol |
| `instrumentKey` | string | `nse-eq-<symbol>` |
| `side` | `buying` \| `selling` | Long or short paper |
| `rank` | 1..5 | Position on that side’s shortlist |
| `scanId` | string \| null | `ScanSnapshot` id when slice 5 exists |
| `ruleVersion` | string | Call-generation rule (slice 5) and/or seal rule |
| `ledgerRuleVersion` | string | `call-swing-1` |
| `primaryLevel` | optional typed level snapshot | Copy of displayed primary at seal (audit only) |
| `entryPriceText` | decimal text | From final bar close when EOD marks the open; null until bar final |
| `provenance` | `observed` \| `synthetic` \| `manual` | Honest label |
| `sealedAt` | IST instant | When the shortlist row was written |
| `availableAt` | IST instant | When the call may be acted on in the ledger (≥ seal; after final bar for marks) |

### 3.3 `CallPosition` (lifecycle of one call)

| Field | Type | Notes |
|---|---|---|
| `callId` | string | FK to `DailyCall` |
| `status` | `pending_mark` \| `open` \| `closed` \| `void` | |
| `openedOn` | date | Session of entry mark |
| `closedOn` | date \| null | |
| `exitReason` | `horizon` \| `opposite_call` \| `unavailable_bar` \| `voided` \| null | |
| `entryPriceText` | decimal text | |
| `exitPriceText` | decimal text \| null | |
| `notionalRupees` | positive int | |
| `shares` | rational as integer micros or lot-rounded qty | Document rounding: floor to whole shares |
| `pnlRupees` | int paise or decimal text | Signed; long: `(exit-entry)*shares`; short: `(entry-exit)*shares` |
| `returnPpm` | int | `round((exit/entry - 1) * 1e6)` for long; negated for short; before costs |
| `correctness` | `correct` \| `incorrect` \| `flat` \| `pending` | See §4 |
| `holdSessions` | int | Trading sessions from open to close inclusive of exit day count rule in §4 |

### 3.4 `EquitySnapshot` (one row per settled session)

| Field | Type | Notes |
|---|---|---|
| `sessionDate` | date | Day whose EOD job completed |
| `equityBefore` | decimal text | |
| `equityAfter` | decimal text | After applying that day’s closed P&L (and optional mark-to-market; default **realized-only**) |
| `realizedPnl` | decimal text | Sum of P&L of positions closed on this date |
| `openCount` | int | |
| `closedCount` | int | |
| `correctCount` / `incorrectCount` / `flatCount` | int | Among positions closed that day |
| `cumulativeReturnPpm` | int | `(equityAfter - initialEquity) / initialEquity * 1e6` |
| `ledgerRuleVersion` | string | |
| `barsFingerprint` | string | Ties settlement to store bar series versions used |

**Default MTM policy:** equity updates on **realized** closes only. Open positions do not change `equityAfter` until closed (simpler, reproducible). Optional `mark_to_market` mode may be added later as a new rule version.

### 3.5 Storage schema (migration `002_call_ledger`)

Append-only tables in schema `market_xray` (same RLS posture as `001_init`):

- `daily_calls`
- `call_positions`
- `equity_snapshots`
- `call_seal_runs` (run log: seal time, scan id or manual hash, counts)

Local store: mirror as JSONL/JSON under `data/store/calls/` with the same fingerprints.

Never store ticks or depth in these tables.

---

## 4. Correctness verification

For a **closed** position with entry price `E`, exit price `X`, side `S`:

```
movePpm = round((X / E - 1) * 1_000_000)   # exact decimal division per PRICE rules
signedPpm = (S == buying) ? movePpm : -movePpm

if abs(signedPpm) <= flatBandPpm: correctness = flat
else if signedPpm > 0:            correctness = correct
else:                             correctness = incorrect
```

- **Correct** means the paper direction made money before costs over the hold, not that a zone “worked.”
- **Flat** is neither correct nor incorrect.
- Pending while `status != closed`.

Hold length (Hindalco-style “after 4 days”):

- Entry session = day 0.
- After **4** further trading sessions, calendar reach is day 4; with `maxHoldSessions = 5`, exit marks on the session where `sessionsSinceOpen >= maxHoldSessions`, or earlier on opposite call.
- Spell the count in UI: `Held 4 sessions · exit reason horizon` with both dates.

---

## 5. Return and cumulative equity

### 5.1 Per-call return

```
return% = (exitPrice - entryPrice) / entryPrice * 100   # buying
return% = (entryPrice - exitPrice) / entryPrice * 100   # selling

pnlRupees = notionalRupees * (return% / 100)
# equivalently: shares = floor(notionalRupees / entryPrice); pnl from share math
```

### 5.2 Cumulative return (followed every call)

With realized-only equity:

```
equity_0 = initialEquityRupees
for each session D in order:
  equity_D = equity_{D-1} + sum(pnlRupees of positions with closedOn == D)
cumulativeReturn% = (equity_last - equity_0) / equity_0 * 100
```

Display both **absolute** rupee P&L and **percent** cumulative return. Label: `Paper · before costs · rule call-swing-1`.

**Sizing note:** `fixed_initial` keeps each call’s notional at `notionalRupees` so early wins do not leverage later calls. An alternate `compound` mode (`notional = equity / maxConcurrent`) requires a new rule version.

---

## 6. Daily process (live, automated)

### 6.1 Calendar triggers (IST)

| When | Job | Action |
|---|---|---|
| ~07:45 | existing `kite:morning` | Login reminder (unchanged) |
| After lists ready | `kite:instruments` / `kite:universe` | Seal universe (unchanged) |
| Session / post-scan | `calls:seal` | Persist today’s shortlist as `DailyCall` rows (idempotent per date+rule) |
| ≥ 08:00 next morning | existing `bars:fetch` | Final bars for D (unchanged) |
| After bars for D final | `calls:eod --session D` | Mark entries, close horizons/opposites, score, write `EquitySnapshot` |

`calls:eod` is the continuous heart: safe to re-run; fingerprint refuses silent bar rewrites without a restatement row.

### 6.2 Algorithmic steps

**A. Call generation (`calls:seal`)**

```
inputs: sessionDate, ScanSnapshot | manualShortlist, CallPolicy, asOf
assert asOf >= sealCutoff(sessionDate)   # e.g. after continuous session or operator override
for side in [buying, selling]:
  for rank, setup in shortlist(side) capped at 5:
    upsert DailyCall{ id, sessionDate, symbol, side, rank, scanId, ... provenance }
do not invent symbols outside the sealed universe
do not forecast beyond these calls
```

**B. Correctness + settlement (`calls:eod`)**

```
load final DailyBarSeries for all open and sealed-pending calls on sessionDate
for each DailyCall on sessionDate with entryPrice null:
  if bar close available: set entry, open CallPosition(status=open)
for each open CallPosition:
  if opposite DailyCall sealed on sessionDate for same symbol: schedule exit today (exitReason=opposite_call)
  else if sessionsSince(openedOn, sessionDate) >= maxHoldSessions: schedule exit (horizon)
  else if bar missing: void or extend per policy (default: hold, mark unavailable; force void after N misses)
for each scheduled exit:
  set exitPrice = close(sessionDate); compute pnl, returnPpm, correctness; status=closed
equityAfter = equityBefore + sum(realized pnl today)
write EquitySnapshot; append run log
```

**C. Cumulative display**

```
show equity curve from EquitySnapshot rows
show open positions with entry, age, unrealized optional (off by default)
show closed table: symbol, side, dates, pnl, return%, correctness
```

---

## 7. Worked example — HINDALCO

Synthetic numbers for illustration only (not market facts).

**Policy:** `notionalRupees = 100_000`, `initialEquity = 1_000_000`, `maxHoldSessions = 5`, flat band ±0.25%.

| Step | Date | Event | Price (close) |
|---|---|---|---|
| 1 | 2026-10-06 | Sealed **buying** call, rank 2 | — |
| 2 | 2026-10-06 | EOD marks entry | **₹700.00** |
| 3 | 2026-10-07 … 10 | Position open | — |
| 4 | 2026-10-10 | Horizon day 4 / forced exit (held 4 sessions after entry day) | **₹728.00** |

**Per-call math (buying)**

```
return% = (728 - 700) / 700 * 100 = 4.00%
shares  = floor(100_000 / 700) = 142
pnl     = 142 * (728 - 700) = ₹3,976
correctness = correct   # signed move +40000 ppm >> 2500
```

**Book**

```
equityBefore = 1_000_000
equityAfter  = 1_000_000 + 3_976 = 1_003_976
cumulativeReturn% = (1_003_976 - 1_000_000) / 1_000_000 * 100 = 0.3976%
```

**Opposite-call variant:** if 2026-10-09 seals **selling** HINDALCO while the buy is open, exit on 10-09 close instead; hold shortens; correctness uses that exit price.

UI copy example:

> HINDALCO · Buying · 06 Oct → 10 Oct · +₹3,976 · +4.00% · Correct  
> Paper book · ₹1,003,976 · cumulative +0.40% · before costs · call-swing-1

---

## 8. Pseudocode (compact)

```text
function sealCalls(sessionDate, shortlist, policy, asOf):
  for each setup in shortlist.buying ∪ shortlist.selling:
    write DailyCall(...)  # idempotent

function settleDay(sessionDate, store, policy):
  bars = loadFinalBars(store, sessionDate)
  openEntries(sessionDate, bars, policy)
  exits = []
  for pos in openPositions():
    if oppositeCall(pos.symbol, sessionDate): exits.append(pos, "opposite_call")
    else if holdSessions(pos, sessionDate) >= policy.maxHoldSessions: exits.append(pos, "horizon")
  for pos, reason in exits:
    closePosition(pos, bars.close[pos.symbol], reason, policy)
  snap = updateEquity(sessionDate, policy)
  return snap

function closePosition(pos, exitPrice, reason, policy):
  retPpm = signedReturnPpm(pos.side, pos.entryPrice, exitPrice)
  pos.correctness = classify(retPpm, policy.flatBandPpm)
  pos.pnlRupees = notionalPnl(pos, exitPrice)
  pos.status = "closed"
```

---

## 9. UI integration

- New panel on the personal board (post slice 5) or a dedicated `ui/calls.html`: today’s sealed calls, open swings, closed with correctness, equity cumulative %.
- Reuse `textContent`-only rendering and formatting helpers from `src/text.js`.
- Never show call P&L as “Live edge” or probability; chip: `Paper ledger`.
- Detail of a stock may link “Ledger history for SYMBOL” without altering evidence sections.

---

## 10. Testing and honesty

- Unit tests: return ppm, flat band, opposite exit, horizon count, idempotent seal/EOD, equity path with two overlapping names.
- Property: restating a bar fingerprint changes settlement only via an explicit restatement path.
- Three TZ test passes like the rest of the package.
- Wording review: no forecast language; unavailable bars never become zero P&L silently.

---

## 11. Implementation checklist (for a later coding slice)

- [x] Verify build basis (0.1.0 / contract v2 / slices 1–4; slice 5 missing) — this doc
- [x] Update teardown block for this proposed ledger — see `orderflow-competitive-research.md` §2 journal row + note
- [ ] Define/implement tables (`002_call_ledger`) and local mirror
- [ ] Implement `calls:seal` / `calls:eod` / `calls:show`
- [ ] Wire seal to slice 5 `ScanSnapshot` when that lands
- [ ] Correctness + equity tests + Hindalco fixture
- [ ] Schedule EOD after `bars:fetch` (launchd or documented morning script chain)
- [ ] UI panel

---

## 12. Explicit non-goals

- Broker orders, live fills, or importing real P&L (that remains a later journal import).
- Intraday call churn or minute-by-minute paper fills.
- Using cumulative return to rank or filter the live shortlist.
- Copying OrderBlock’s journal product or strength formula.
- Speculative targets, stop auto-placement, or ML forecasts beyond the sealed daily calls.
