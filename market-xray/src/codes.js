// Every machine-readable code in one place. Wording lives in text.js.
// This module imports only ./history-codes.js, which imports nothing, so the
// domain layer never depends on wording.

import { HISTORY_ERROR_CODES, HISTORY_REASON_CODES, HISTORY_RECORD_FIELDS } from './history-codes.js';

/** Error codes. SPEC.md has one row per code with an `err-<code>` anchor. */
export const ERROR_CODES = Object.freeze({
  missing_field: 'A required field is missing.',
  unknown_field: 'The input has a field this record does not accept.',
  bad_type: 'A field has the wrong type.',
  bad_enum: 'A field has a value outside its allowed set.',
  bad_price: 'A price string is not a plain positive decimal.',
  price_bounds: 'A price is too large or has too many decimal places.',
  bad_quantity: 'A quantity is not a safe integer in range.',
  unit_mismatch: 'Quantities with different units or segments were combined.',
  bad_timestamp: 'A timestamp is not strict ISO 8601 with an explicit offset.',
  bad_date: 'A date is not a real YYYY-MM-DD calendar date.',
  time_order: 'Times are out of order, inside one record or between asOf and the policy.',
  availability_before_event: 'A record claims to be available before the event it describes.',
  tick_misaligned: 'A price is not a whole multiple of the tick in force on its date.',
  tick_schedule: 'The tick schedule is malformed or does not cover the date.',
  inverted_range: 'A range has its low at or above its high.',
  unordered_levels: 'Order-book levels are not in price order.',
  duplicate_level: 'Two order-book levels share a price.',
  bins_invalid: 'Volume-profile bins are not sorted, contiguous and reconciled.',
  coverage_invalid: 'A coverage object is malformed or inconsistent.',
  bucket_mismatch: 'Volume buckets, units or segments do not match.',
  unsafe_text: 'A display string has control, line-separator, bidi or invisible format characters, or is too long.',
  bad_link: 'A link is not an https URL.',
  not_a_level: 'This record has no single price level to show.',
  selector_required: 'An order-book snapshot needs a side and level selector.',
  ctx_required: 'A required context key is missing.',
  unknown_ctx_key: 'The context has a key no function accepts.',
  related_required: 'Reported activity needs its related versions to judge corrections.',
  unvalidated_record: 'The object was not created by a Market X-Ray constructor.',
  duplicate_version: 'Two records claim the same version of one source event.',
  bad_supersedes: 'A correction points at a version that is not older.',
  mismatched_event: 'A related version belongs to a different source event.',
  instrument_mismatch: 'Evidence belongs to a different instrument.',
  direction_mismatch: 'Evidence points the opposite way to the setup.',
  invalid_primary: 'The setup primary level is missing, side-less, price-less or replaced.',
  not_known_at_asof: 'Evidence was not yet available at the as-of time.',
  not_display_kind: 'This kind has no display line.',
  snapshot_date: 'A dated instrument list or universe snapshot was used for a date it does not cover.',
  duplicate_key: 'Two entries in one list or snapshot share a key that must be unique.',
  crossed_book: "An order book's best bid is at or above its best ask outside an auction phase.",
  ...HISTORY_ERROR_CODES,
});

/** Reasons a piece of evidence is unavailable or not current. */
export const REASON_CODES = Object.freeze([
  'not_connected',
  'no_match',
  'no_data_for_instrument',
  'chart_only',
  'not_yet_available',
  'withdrawn',
  'baseline_missing',
  'baseline_zero',
  'no_contract_in_source',
  'no_history_for_this_contract',
  'superseded',
  'invalidated',
  'expired',
  'stale',
  'truncated',
  'below_expected',
  'covered_below_total',
  'reported_history',
  'profile_window',
  'contract_expired',
  'not_loaded',
  'failed_validation',
  'market_closed',
  ...HISTORY_REASON_CODES,
]);

/** Reasons that claim a source answered. They can only be built for a connected source. */
export const CONNECTED_ONLY_REASONS = Object.freeze(['no_match', 'no_data_for_instrument', 'no_contract_in_source', 'no_history_for_this_contract']);

/** Situations understood by availabilityText. Futures reasons are a subset. */
export const SITUATIONS = Object.freeze(['not_connected', 'no_match', 'no_data_for_instrument', 'chart_only', 'demo']);
export const FUTURES_REASONS = Object.freeze(['no_contract_in_source', 'not_connected', 'no_history_for_this_contract']);

/** Availability kinds understood by availabilityText. */
export const AVAILABILITY_KINDS = Object.freeze(['demo', 'chart', 'depth', 'institutional', 'futures']);

/**
 * Required and optional input fields for every record constructor. Constructors
 * read their field lists from here and DATA_CONTRACT.md mirrors them; the drift
 * test compares the two. Changing a required list bumps CONTRACT_VERSION.
 */
const fields = (required, optional) => Object.freeze({ required: Object.freeze(required), optional: Object.freeze(optional) });
export const RECORD_FIELDS = Object.freeze({
  Instrument: fields(
    ['id', 'exchange', 'segment', 'symbol', 'series', 'currency', 'tickSchedule', 'sourceId', 'provenance', 'availableAt'],
    ['isin', 'lotSize', 'underlying', 'expiry', 'rollConvention', 'sourceRef']),
  Quote: fields(['id', 'instrument', 'lastPrice', 'exchangeTime', 'availableAt', 'sourceId', 'provenance'], ['sourceRef', 'dayOpen', 'dayHigh', 'dayLow', 'previousClose', 'dayVolume']),
  ChartZone: fields(
    ['id', 'instrument', 'direction', 'low', 'high', 'originTime', 'confirmedAt', 'ruleVersion', 'availableAt', 'sourceId', 'provenance'],
    ['invalidatedAt', 'expiresAt', 'sourceRef']),
  LiquiditySnapshot: fields(
    ['id', 'instrument', 'venue', 'unit', 'bids', 'asks', 'exchangeTime', 'receiveTime', 'snapshotSemantics', 'coverage', 'sourceId', 'provenance'],
    ['sequence', 'sourceRef', 'sessionPhase']),
  InstitutionalActivity: fields(
    ['id', 'instrument', 'participant', 'classification', 'activityType', 'side', 'quantity', 'eventDate', 'publishedAt',
      'publicationTimeBasis', 'availableAt', 'sourceLink', 'sourceEventId', 'sourceEventIdBasis', 'sourceId', 'provenance'],
    ['price', 'priceSemantics', 'value', 'sourceVersion', 'supersedesSourceVersion', 'supersedesSourceEventId', 'correctionsLinkable', 'status', 'sourceRef']),
  VolumeProfile: fields(
    ['id', 'instrument', 'venue', 'window', 'bins', 'method', 'coveredQuantity', 'totalQuantity', 'correctionsNote', 'availableAt', 'sourceId', 'provenance'],
    ['resolution', 'allocationRule', 'sourceRef']),
  VolumeContext: fields(
    ['id', 'instrument', 'numerator', 'baseline', 'numeratorBucket', 'baselineBucket', 'sessionDate', 'baselineMethod', 'ruleVersion', 'coverage', 'availableAt', 'sourceId', 'provenance'],
    ['sourceRef']),
  InstrumentContext: fields(['id', 'futures', 'stock', 'volume', 'openInterest', 'observedAt', 'coverage', 'availableAt', 'sourceId', 'provenance'], ['sourceRef']),
  SetupCandidate: fields(
    ['id', 'instrument', 'direction', 'evidence', 'primary', 'related', 'reasonCodes', 'asOf', 'ruleVersion', 'sourceId'],
    ['provenance', 'sourceRef']),
  ...HISTORY_RECORD_FIELDS,
});

/**
 * Placeholder setup reasons. Slice 5 replaces these with versioned gate rules;
 * fixtures use them only to exercise SetupCandidate validation.
 */
export const CANDIDATE_REASON_CODES = Object.freeze(['volume_above_usual', 'near_level', 'fixture_placeholder']);
