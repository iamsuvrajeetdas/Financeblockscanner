// Every user-visible string is defined here, once. Display strings are plain
// text: renderers must insert them with textContent, never as HTML.
import { formatPriceAt } from './price.js';
import { formatDate } from './time.js';
import { HISTORY_REASON_TEXT } from './history-reasons.js';

export const SEP = ' · ';

export const LABELS = Object.freeze({
  bid: 'Buy orders',
  ask: 'Sell orders',
  emptyBid: 'No visible buy orders',
  emptyAsk: 'No visible sell orders',
  chartZone: 'Chart zone',
  reportedBuy: 'Reported buy',
  reportedSell: 'Reported sell',
  reportedTransaction: 'Reported transaction',
  reportedHolding: 'Reported holding',
  tradedVolume: 'Traded volume',
  now: 'Now',
  volume: 'Volume',
  futures: 'Futures context',
  pastComparisons: 'Past comparisons',
});

export const TAGS = Object.freeze({
  visible: 'Visible',
  estimated: 'Estimated',
  reported: 'Reported',
  exact: 'Exact trades',
});

/** Labels used when a kind of evidence is missing. */
export const MISSING_LABELS = Object.freeze({
  LiquiditySnapshot: 'Visible orders',
  Quote: 'Now',
  ChartZone: 'Chart zone',
  InstitutionalActivity: 'Reported activity',
  VolumeProfile: 'Traded volume',
  VolumeContext: 'Volume',
  InstrumentContext: 'Futures context',
  HistoricalMatchSet: 'Past comparisons',
});

export const STATUS = Object.freeze({
  live: 'Live',
  demo: 'Demo data',
  activeZone: 'Active zone',
});

/** Wording for session phases other than continuous, closed and unknown (src/session.js). */
export const PHASE_TEXT = Object.freeze({ pre_open: 'pre-open auction', closing_auction: 'closing auction', post_close: 'post-close session' });

/** Status words used inside evidence lines. */
export const TEXT = Object.freeze({
  unavailable: 'Unavailable',
  volumeUnavailable: 'Volume unavailable',
});

/** "As of 10:45:00" for current futures and volume context. */
export function currentAsOfText(time) {
  return `As of ${time}`;
}

const SIDE_NAMES = Object.freeze({ bid: 'buy side', ask: 'sell side' });

/** Wording for reason codes from codes.js. */
export const REASON_TEXT = Object.freeze({
  not_connected: 'source not connected',
  no_match: 'no matching report',
  no_data_for_instrument: 'no data for this stock',
  chart_only: 'chart data only',
  not_yet_available: 'not yet available at this time',
  withdrawn: 'withdrawn by source',
  baseline_missing: 'baseline missing',
  baseline_zero: 'baseline is zero',
  no_contract_in_source: 'no contract in source',
  no_history_for_this_contract: 'no history for this contract',
  superseded: 'replaced by a later version',
  invalidated: 'zone invalidated',
  expired: 'zone expired',
  stale: 'older than the freshness limit',
  truncated: 'source truncated the depth',
  below_expected: 'coverage below expected',
  covered_below_total: 'covered volume below total',
  reported_history: 'reported history',
  profile_window: 'past profile window',
  contract_expired: 'contract expired',
  not_loaded: 'not loaded for this stock',
  failed_validation: 'failed the record check',
  market_closed: 'market closed',
  ...HISTORY_REASON_TEXT,
});

export function reasonText(code) {
  return REASON_TEXT[code] ?? code;
}

/** Availability lookup keyed by "kind/situation". */
const AVAILABILITY = Object.freeze({
  'demo/demo': 'Demo data',
  'chart/chart_only': 'Chart data only',
  'institutional/no_match': 'No matching institutional report available',
  'institutional/not_connected': 'Institutional reports unavailable · source not connected',
  'depth/not_connected': 'Visible orders unavailable · source not connected',
  'depth/no_data_for_instrument': 'Visible orders unavailable · no depth for this stock',
  'futures/no_contract_in_source': 'Futures context unavailable · no contract in source',
  'futures/not_connected': 'Futures context unavailable · source not connected',
  'futures/no_history_for_this_contract': 'Futures context unavailable · no history for this contract',
});

export function availabilityLookup(kind, situation) {
  return AVAILABILITY[`${kind}/${situation}`];
}

export const AVAILABILITY_KEYS = Object.freeze(Object.keys(AVAILABILITY));

/** Indian digit grouping of a string of digits: "120000" -> "1,20,000". */
export function groupIndian(digits) {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let head = digits.slice(0, -3);
  const groups = [];
  while (head.length > 2) {
    groups.unshift(head.slice(-2));
    head = head.slice(0, -2);
  }
  if (head.length > 0) groups.unshift(head);
  return `${groups.join(',')},${last3}`;
}

/** Format a non-negative safe integer with Indian grouping. */
export function formatCount(value) {
  return groupIndian(String(value));
}

/** "24,000 shares" */
export function formatQuantityText(value, unit) {
  return `${formatCount(value)} ${unit}`;
}

/** "₹1,234.56" with at least `minScale` decimals. */
export function formatRupees(price, minScale) {
  const text = formatPriceAt(price, minScale);
  const dot = text.indexOf('.');
  const intPart = dot === -1 ? text : text.slice(0, dot);
  const frac = dot === -1 ? '' : text.slice(dot);
  return `₹${groupIndian(intPart)}${frac}`;
}

/**
 * Format a typed level: "₹686.40", "₹684.00–₹686.40", "₹1,234.5678 weighted average",
 * "₹1,234.56 trade or weighted average".
 */
export function formatLevel(level) {
  const scale = level.displayScale;
  if (level.isRange) return `${formatRupees(level.low, scale)}–${formatRupees(level.high, scale)}`;
  const price = formatRupees(level.low, scale);
  if (level.semantics === 'weighted_average') return `${price} weighted average`;
  if (level.semantics === 'ambiguous') return `${price} trade or weighted average`;
  return price;
}

/** "same day", "1 day later", "3 days later" */
export function lagText(days) {
  if (days === 0) return 'same day';
  if (days === 1) return '1 day later';
  return `${days} days later`;
}

export function publishedText(days) {
  return `published ${lagText(days)}`;
}

export function institutionalPer(source) {
  return `institutional per ${source}`;
}

export function asOfText(time) {
  return `as of ${time}`;
}

export function confirmedText(time) {
  return `confirmed ${time}`;
}

export function estimatedFromText(resolution) {
  return `Estimated from ${resolution} bars`;
}

export function windowText(date, startHM, endHM) {
  return `${formatDate(date)} ${startHM}–${endHM}`;
}

export function ratioText(tenths) {
  return `${Math.floor(tenths / 10)}.${tenths % 10}× usual`;
}

export function futuresContractText(symbol, expiryDate) {
  return `${symbol} ${formatDate(expiryDate)} FUT`;
}

export function futuresVolumeText(value, unit) {
  return `volume ${formatQuantityText(value, unit)}`;
}

export function openInterestText(value, unit) {
  return `OI ${formatQuantityText(value, unit)}`;
}

export const STATE_TEXT = Object.freeze({
  historical: (when) => `Historical${SEP}${when}`,
  stale: (time) => `Stale${SEP}as of ${time}`,
  partial: (observed, expected, unit) => `Partial coverage${SEP}${formatCount(observed)}/${formatCount(expected)} ${unit}`,
  /** One entry per truncated book side: [{ side: 'bid' | 'ask', observed, expected, unit }]. */
  partialSides: (sides) => `Partial coverage${SEP}${sides.map((s) => `${SIDE_NAMES[s.side]} ${formatCount(s.observed)}/${formatCount(s.expected)} ${s.unit}`).join(', ')}`,
  expired: (date) => `Expired zone${SEP}${formatDate(date)}`,
  superseded: (n) => `Superseded by version ${n}`,
  withdrawn: () => 'Withdrawn by source',
  unavailable: (code) => `Unavailable${SEP}${reasonText(code)}`,
  marketClosed: (time) => `Market closed${SEP}as of ${time}`,
  livePhase: (phase) => `${STATUS.live}${SEP}${PHASE_TEXT[phase]}`,
});

export function demoWith(stateText) {
  return stateText ? `${STATUS.demo}${SEP}${stateText}` : STATUS.demo;
}
