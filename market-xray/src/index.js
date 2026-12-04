// Public API. Fixtures are deliberately not exported here: import the fixture
// modules directly in demos and tests so production imports never build demo data.
export { ContractError, NotALevel, UnitMismatch, TickMisaligned, PriceFormatError, ERROR_CODES } from './errors.js';
export { REASON_CODES, SITUATIONS, FUTURES_REASONS, AVAILABILITY_KINDS, CANDIDATE_REASON_CODES, RECORD_FIELDS } from './codes.js';
export { FEATURE_REASON_CODES, COMPARISON_REASON_CODES } from './history-codes.js';
export { isRegistered } from './registry.js';
export { parsePrice, toPrice, formatPrice, comparePrice, priceEquals, isMultipleOf, MAX_SCALE } from './price.js';
export { makeQuantity, addQuantity, UNITS, SEGMENTS } from './quantity.js';
export { parseInstant, parseDate, istDate, dayDiff, formatDate, formatTimeRelative, formatIstInstant, IST_OFFSET_MS } from './time.js';
export { makeInstrument, instrumentKey, tickSizeOn } from './instrument.js';
export { formatLevel, groupIndian } from './text.js';
export {
  CONTRACT_VERSION, RECORD_KINDS, PROPOSED_POLICY, SESSION,
  makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity, makeVolumeProfile,
  makeVolumeContext, makeInstrumentContext, makeSetupCandidate, unavailable, deriveSourceEventId,
  availabilityTime, isKnownAsOf, primaryLevel, isActiveBookLevel, evidenceState,
  chainId, validateVersionChain, resolveAsOf, volumeRatio, bucketEnd, recordToInput, reviveRecord,
} from './evidence.js';
export { evidenceLabel, evidenceParts, evidenceLine, stateText, statusParts, displayStatus } from './display.js';
export { SOURCE_REGISTRY, SOURCE_IDS, connectionFor, sourceConnectionFor, availabilityText, makeSourceRegistry } from './sources.js';
export { SESSION_PHASES, AUCTION_PHASES, DAY_STATUSES, CAS_START_DATE, sessionWindows, sessionPhaseAt, classifyDay } from './session.js';
export { makeDailyBarSeries, decimalFromFloat, barRowsFingerprint, barSeriesFingerprint, barFinalAt, PRICE_BASES, MAX_BAR_SCALE, MAX_BAR_VOLUME, DAY_BAR_FINAL_AFTER, BAR_FINALITY } from './bars.js';
export { buildSessionCalendar, latestBarSession } from './calendar.js';
export { makeComparisonDefinition, PROPOSED_COMPARISON, HISTORY_RULE_VERSION, RULE_VERSIONS } from './comparison-definition.js';
export { makePriceVolumeEvent, buildPriceVolumeEvents, matchFeatures } from './features.js';
export { makeHistoricalMatchSet, matchEpisodes } from './matcher.js';
export { makeEventOutcome, measureOutcomes, summarizeOutcomes } from './outcomes.js';
export { matchSetState } from './history-state.js';
export { compareHistory, countComparable, comparisonUnavailable, historyCacheKey, reviveComparisonResult, HISTORY_ENGINE_VERSION } from './comparison.js';
export { comparisonView } from './comparison-display.js';
export { RULE_SET } from './rule-sets.js';
export { COSTS } from './costs.js';
export { canonicalJson } from './canonical.js';
export { scanDay, dataDay } from './scan.js';
export { callLedger, coinDraw, summarizeLedger } from './ledger.js';
