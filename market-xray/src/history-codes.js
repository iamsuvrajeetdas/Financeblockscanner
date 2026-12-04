// Machine-readable codes and field lists for the slice 3 history records.
// This module imports nothing: codes.js spreads these tables into ERROR_CODES,
// REASON_CODES and RECORD_FIELDS, so there is one source and no import cycle.

/** Error codes added by the history engine. SPEC.md has one row per code. */
export const HISTORY_ERROR_CODES = Object.freeze({
  float_price: 'A binary float cannot become an exact decimal within the allowed scale.',
  bar_invalid: 'A daily bar has an open, high, low or close outside its own range.',
  feature_invalid: 'Session features disagree with the inputs they were computed from.',
  episode_invalid: 'Episodes are out of order, break the cooldown, or fall outside the search window.',
  selection_invalid: 'The last-5 or last-10 selection is not the most recent matured episodes.',
  outcome_invalid: 'An outcome date, return or classification disagrees with its closes.',
  series_mismatch: 'Records come from different bar series, calendars or rule versions.',
});

/** Reasons a daily comparison, or one of its sessions, is unavailable. */
export const HISTORY_REASON_CODES = Object.freeze([
  'missing_session',
  'short_session',
  'prior_close_missing',
  'volatility_history',
  'zero_volatility',
  'daily_comparison',
  'insufficient_history',
  'no_comparable_episodes',
  'bars_refused',
]);

/** Reasons a session has no features. baseline_missing is a slice 1 reason code. */
export const FEATURE_REASON_CODES = Object.freeze(['prior_close_missing', 'baseline_missing', 'volatility_history', 'zero_volatility', 'short_session']);

/** Reasons a whole ComparisonResult is unavailable. */
export const COMPARISON_REASON_CODES = Object.freeze(['missing_session', 'bars_refused', ...FEATURE_REASON_CODES]);

/**
 * Required and optional input fields of the five history records, in the same
 * shape as RECORD_FIELDS in codes.js. DATA_CONTRACT.md mirrors them.
 */
const fields = (required, optional) => Object.freeze({ required: Object.freeze(required), optional: Object.freeze(optional) });
export const HISTORY_RECORD_FIELDS = Object.freeze({
  DailyBarSeries: fields(
    ['id', 'instrument', 'interval', 'priceBasis', 'bars', 'availableAt', 'sourceId', 'provenance'],
    ['adjustmentNote', 'excluded', 'sourceRef', 'finality']),
  PriceVolumeEvent: fields(
    ['id', 'instrument', 'sessionDate', 'sessionIndex', 'seriesFingerprint', 'calendarFingerprint', 'ruleVersion', 'observation', 'features',
      'availableAt', 'sourceId', 'provenance'],
    ['sourceRef']),
  ComparisonDefinition: fields(
    ['id', 'ruleVersion', 'status', 'priceBasis', 'flatBandPpm', 'volume', 'move', 'trend', 'episodes', 'horizons', 'selection', 'searchWindow',
      'baseline', 'availableAt'],
    ['note']),
  HistoricalMatchSet: fields(
    ['id', 'instrument', 'cohort', 'ruleVersion', 'seriesFingerprint', 'calendarFingerprint', 'criteria', 'reference', 'searchWindow', 'episodes',
      'counts', 'selected', 'asOf', 'availableAt', 'sourceId', 'provenance'],
    ['sourceRef']),
  EventOutcome: fields(
    ['id', 'instrument', 'episodeId', 'seriesFingerprint', 'calendarFingerprint', 'priceBasis', 'flatBandPpm', 'reference', 'horizons',
      'availableAt', 'sourceId', 'provenance'],
    ['sourceRef']),
});
