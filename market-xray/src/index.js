// Public API. Fixtures are deliberately not exported here: import ./fixtures.js
// directly in demos and tests so production imports never build demo data.
export { ContractError, NotALevel, UnitMismatch, TickMisaligned, PriceFormatError, ERROR_CODES } from './errors.js';
export { REASON_CODES, SITUATIONS, FUTURES_REASONS, AVAILABILITY_KINDS, CANDIDATE_REASON_CODES, RECORD_FIELDS } from './codes.js';
export { isRegistered } from './registry.js';
export { parsePrice, toPrice, formatPrice, comparePrice, priceEquals, isMultipleOf, MAX_SCALE } from './price.js';
export { makeQuantity, addQuantity, UNITS, SEGMENTS } from './quantity.js';
export { parseInstant, parseDate, istDate, dayDiff, formatDate, formatTimeRelative, IST_OFFSET_MS } from './time.js';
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
