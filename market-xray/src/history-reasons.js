// Wording for the history reason codes in history-codes.js. This module imports
// nothing; text.js spreads HISTORY_REASON_TEXT into REASON_TEXT.

export const HISTORY_REASON_TEXT = Object.freeze({
  missing_session: 'no bar for this session',
  short_session: 'short special session',
  prior_close_missing: 'no close for the previous session',
  volatility_history: 'fewer than 20 prior daily moves',
  zero_volatility: 'no price movement in the prior sessions',
  daily_comparison: 'daily comparison',
  insufficient_history: 'insufficient comparable history',
  no_comparable_episodes: 'no comparable episodes in the search window',
  bars_refused: 'daily bars failed their check',
});
