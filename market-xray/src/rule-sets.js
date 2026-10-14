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
