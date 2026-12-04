// The call ledger's one rule set (CALL_LEDGER_SPEC.md §3.7, SPEC.md §9): the slice 5 zone
// and gate constants and the paper-call constants. The scan job hashes `constants` as
// canonical JSON (SHA-256): the rule set id is 'rs-' plus the hash's first 12 hex
// characters. `frozenAt` and `constantsHash` are set once, at the freeze, before the first
// live seal; the job refuses to seal before that, or when the constants no longer match
// the pinned hash. A change after the freeze is a new rule set, never an edit.
import { deepFreeze } from './registry.js';

export const RULE_SET = deepFreeze({
  constants: {
    'zone-daily-1': {
      // The base session's median volume is FEAT's: 20 prior valid sessions within the last 30.
      baselineSessions: 20,
      baselineSpanMax: 30,
      // 200 × vol(B) ≥ baseVolumePct × M2(B), M2 the sum of the two middle volumes: 2.00× the median.
      baseVolumePct: 200,
      // Bullish when 3 × (close − low) ≥ 2 × (high − low), bearish when 3 × (close − low) ≤ high − low.
      closeBandParts: 3,
      zoneLifeSessions: 10,
      rounding: 'outward_to_month_tick',
    },
    'gates-daily-1': {
      // G3: 200 × vol(D) ≥ unusualVolumePct × M2(D), 1.50× the median.
      unusualVolumePct: 150,
      // G2: the two middle traded values (close × volume) of the 20 baseline sessions sum to at least twice this.
      minMedianTradedValueRupees: 100000000,
      minCoveragePct: 95,
      nearLevelPct: 2,
      capPerSide: 5,
      tieBreak: 'symbol_code_unit',
    },
    'call-swing-1': {
      notionalRupees: 100000,
      bookRupees: 5000000,
      horizonSessions: 5,
      flatBandPpm: 2500,
      extendOnRepeat: false,
      closeFallback: 'next_open',
      openBasisAllowed: true,
      openAuctionIst: '09:00',
      closeAuctionIst: '15:15',
    },
  },
  // Frozen on 15 Oct 2026, after the open check (openBasisAllowed true), before any replay or live seal: rs-720102371efd.
  frozenAt: '2026-10-15T00:36:00+05:30',
  constantsHash: '720102371efdfa7d7101bc5f4dbbb2f0213c69f5fd7824f6cecd407259cd9d8e',
});

/**
 * The NSE-sourced rule set (eng review D6, D7, D14): the same zone and gate constants, bars from the NSE
 * UDiFF files only (never stitched onto Kite bars, which differ in volume), ticks from NSE's price slabs,
 * splits and bonuses from F&O lot changes, and a seal written after the close auction enters at the next
 * auction. A new rule set, not an edit of rs-720102371efd. Unfrozen: it is frozen after the 400-session
 * backfill, before its first seal.
 */
export const NSE_RULE_SET = deepFreeze({
  constants: {
    'zone-daily-1': RULE_SET.constants['zone-daily-1'],
    'gates-daily-1': RULE_SET.constants['gates-daily-1'],
    'call-swing-1': { ...RULE_SET.constants['call-swing-1'], lateSealEntry: 'next_auction' },
    'source-nse-1': {
      bars: 'nse-udiff',
      // Month M's tick is the slab of the last close in month M − 1. A close below slabsBelow[i] takes ticks[i]; above all, the last tick.
      tickReview: 'last_close_of_previous_month',
      slabsBelow: ['250', '1000', '5000', '10000', '20000'],
      ticks: ['0.01', '0.05', '0.1', '0.5', '1', '5'],
    },
    // src/corporate-actions.js (D17): a lot change matches a split or bonus when open ÷ previous close is within lotMatchPct% of
    // old lot ÷ new lot; otherwise an open more than gapPct% from the previous close is a possible corporate action.
    'corporate-actions-1': { lotMatchPct: 15, gapPct: 20 },
  },
  frozenAt: null,
  constantsHash: null,
});
