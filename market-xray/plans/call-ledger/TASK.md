# Task for the next session: daily call ledger (from the user, 13 Oct 2026)

Run `/autoplan` on this task, starting from the existing draft `market-xray/CALL_LEDGER_SPEC.md`.

**Task.** Create a detailed specification for a feature that:
1. Generates daily buying and selling calls.
2. Records whether each call was correct or incorrect.
3. Tracks the profit or loss for each call over time.
4. Calculates the cumulative return as a percentage if every call were followed.
5. Updates all metrics at the end of each trading day, supporting a swing-strategy approach.
6. Updates the existing teardown block if the current build is based on the latest update.

**Context.** The current build may rely on a recent update; if so, the teardown block must be revised to reflect the new content. The new feature must remain live and operate continuously. Example: "Hindalco is a buy today; after 4 days it becomes a sell. Show the profit/loss and how it affects the overall return."

**Inputs.** Current build information ([FILL: build version]); daily market data feed ([FILL: data source]); the list of generated calls (buy/sell) for each day; historical price data for each ticker; the user's swing-strategy parameters ([FILL: swing parameters]).

**Output requirements.** A comprehensive design document covering data flow, storage schema, calculation formulas and the daily update process; example calculations using the Hindalco scenario, showing profit/loss and percentage return; pseudocode or algorithmic steps for call generation, correctness verification and return calculation (for example `return% = (final equity - initial equity) / initial equity * 100`); a clear statement of how the feature integrates with the existing system without disrupting other components.

**Constraints.** Do not modify any part of the system unrelated to the teardown block update. Do not introduce speculative predictions beyond the daily calls. All calculations transparent and reproducible. The feature must run daily without manual intervention.

**Execution checklist.** Verify whether the current build depends on the recent update; update the teardown block accordingly; define data structures for calls and outcomes; implement daily call generation logic; add a correctness-checking mechanism; create return-calculation formulas; ensure daily end-of-day updates run automatically; document integration steps with the existing system.

**Conflict resolution.** If updating the teardown block conflicts with keeping the new feature live, keep the feature live and make the minimal necessary change to the teardown block.

## User decisions (13 Oct 2026, 20:45 IST)

1. **Call source: build slice 5 first, then the ledger.** Slice 5 (declared qualification gates, transparent ranking, full-universe scan of the 213-stock universe, up to five buying and five selling setups a day) comes first; the ledger then seals each day's qualified setups as that day's calls. No interim stopgap rule.
2. **Scope change approved, and the ledger is a tab on the main screen.** Calls, correct/incorrect, per-call profit or loss and cumulative return "if every call were followed" appear as their own tab on the front page beside the buying/selling lists (not a hidden report). Default taken: a private, forward-only paper record (calls sealed before outcomes, settled after 08:00 IST next day on final bars, shown before and after estimated costs, never back-filled, not shared with others); the user did not choose between this and an editable history, so confirm it at the start.
3. **Timing: next session**, starting with /autoplan on this task and slice 5 together.

## Facts for the next session (checked 13 Oct 2026, 20:30 IST)

- **Draft already exists:** `market-xray/CALL_LEDGER_SPEC.md` (388 lines; written by another session at about 20:02–20:06 on 13 Oct, unreviewed; committed to main inside d6f8f51). It defines CallPolicy, DailyCall, CallPosition, EquitySnapshot, migration `002_call_ledger`, correctness rules, per-call and cumulative return, the daily process, a HINDALCO example, pseudocode, UI integration and non-goals. Review it, do not restart.
- **Teardown block:** the OrderBlock teardown. The live copy that session updated is `/Users/suvrajeet/Documents/New project/orderflow-competitive-research.md` (build note, journal row and multi-day row), which is in the parent folder: a separate repository of unrelated work, never commit there. This repository's copy is Archive A of `ORDERFLOW_KNOWLEDGE_BASE.md` (not yet updated). Current build: `market-xray@0.1.0`, contract version 2, slices 1-4 plus storage on main (commit 385ff27 or later); slice 5 not built.
- **Dependency:** calls need a shortlist. Slice 5 (qualification gates, ranking, full-universe scan) is not built; today only unqualified demo setups and a stock lookup exist. Decide whether the ledger waits for slice 5 or uses a declared interim rule.
- **Scope change to decide explicitly:** the confirmed scope so far says "no confidence or profitability score" and the screen says "not qualified · not ranked". A paper ledger of calls with correctness and cumulative return changes that; record it as a user decision. Keep it a forward-only paper record: calls sealed before any outcome is known, close-to-close on adjusted bars, before costs (show costs separately), never back-filled.
- **Sharing:** issuing buy/sell calls to other people in India falls under SEBI's research analyst rules; this stays a private tool unless that is resolved.
- **Data to build on:** 213-stock universe, 1,55,786 daily bars in Supabase (`market_xray` schema), the history engine's calendar, the 07:45 IST morning job (add the end-of-day settle after 08:00 IST next day, when bars are final).
