// Every user-visible string of the slice 3 history panel. Plain text only:
// renderers insert it with textContent. Every rupee amount says "adjusted close",
// ratios are shown in hundredths and percentages are rounded half away from zero
// to hundredths of a percent. No wording here speaks of wins, chances or forecasts.
import { SEP, STATE_TEXT, formatRupees, formatCount } from './text.js';
import { formatDate } from './time.js';

const pad2 = (n) => String(n).padStart(2, '0');

/** floor(abs / unit), plus one when the remainder is at least half the unit. */
export function halfAway(abs, unit) {
  return Math.floor(abs / unit) + (abs % unit >= unit / 2 ? 1 : 0);
}

const hundredthsText = (h) => `${formatCount(Math.floor(h / 100))}.${pad2(h % 100)}`;

/** '+1.15%', '−0.42%' (U+2212) or '0.00%' for a change in parts per million. */
export function percentText(ppm) {
  const h = halfAway(Math.abs(ppm), 100);
  const sign = h === 0 ? '' : ppm > 0 ? '+' : '−';
  return `${sign}${hundredthsText(h)}%`;
}

/** '2.80×' for 280 hundredths. */
export function ratioHundredthsText(hundredths) {
  return `${hundredthsText(hundredths)}×`;
}

/** '1.40× usual daily move' for a move of 1.40 standard deviations either way. */
export function moveSizeText(zHundredths) {
  return `${ratioHundredthsText(Math.abs(zHundredths))} usual daily move`;
}

/** 'Daily comparison · based on 09 Oct 2026' */
export function dailyComparisonText(day) {
  return `Daily comparison${SEP}based on ${formatDate(day)}`;
}

/** 'Stale · based on 09 Oct 2026' */
export function staleComparisonText(day) {
  return `Stale${SEP}based on ${formatDate(day)}`;
}

/** 'Partial coverage · 480/500 sessions' */
export function partialComparisonText(withFeatures, sessions) {
  return STATE_TEXT.partial(withFeatures, sessions, 'sessions');
}

const DIRECTION = Object.freeze({ up: 'Price rising', down: 'Price falling', flat: 'Price flat' });
const TREND = Object.freeze({ up: 'prior 20 sessions rising', down: 'prior 20 sessions falling', sideways: 'prior 20 sessions sideways' });
const plural = (n, one, many) => `${formatCount(n)} ${n === 1 ? one : many}`;
const volumeText = (rvHundredths) => `Full-session volume ${ratioHundredthsText(rvHundredths)} the 20-session median`;
const horizonText = (n) => (n === 1 ? '+1 trading day' : `+${n} trading days`);
const adjustedClose = (price) => `${formatRupees(price, 2)} adjusted close`;
const factorText = (f) => `within a factor of ${f} of this session's`;
const EXCLUSION_TEXT = Object.freeze({ close_differs: 'close differs from the exchange close', missing_in_source: 'missing from the source' });

export const HISTORY_TEXT = Object.freeze({
  direction: DIRECTION,
  trend: TREND,
  trendUnknown: 'prior 20-session trend not available',
  reference: (dir, ppm, rvHundredths, zHundredths, trend) =>
    [`${DIRECTION[dir]} ${percentText(ppm)}`, volumeText(rvHundredths), moveSizeText(zHundredths), ...(trend ? [TREND[trend]] : [])].join(SEP),
  barNotFinal: (day) => `${formatDate(day)}${SEP}daily bar not final yet`,
  excluded: (list) => `Excluded sessions: ${list.map((e) => `${formatDate(e.date)} (${EXCLUSION_TEXT[e.reason]})`).join(', ')}`,
  searched: (first, last, withData, total) => `Searched ${formatDate(first)} – ${formatDate(last)}${SEP}${formatCount(withData)} of ${formatCount(total)} sessions with data`,
  found: (found, matured, pending) => `${plural(found, 'comparable episode', 'comparable episodes')}${SEP}${formatCount(matured)} with all outcomes${SEP}${formatCount(pending)} pending`,
  last: (n) => `Last ${n}`,
  shown: (shown, size) => (shown === size ? `${size} most recent` : `${shown} of ${size}${SEP}fewer comparable episodes exist`),
  horizon: horizonText,
  rowCounts: `Higher${SEP}lower${SEP}flat`,
  rowMedian: 'Median change',
  rowRange: 'Range',
  counts: (higher, lower, flat, available, n) => `${higher}${SEP}${lower}${SEP}${flat}${available < n ? ` (${available} of ${n} with a close)` : ''}`,
  range: (min, max) => `${min} to ${max}`,
  noClose: 'no close',
  baseline: (n, from) => `Same-stock baseline${SEP}${plural(n, 'episode', 'episodes')} since ${formatDate(from)}${SEP}volume condition removed`,
  baselineTitle: 'Same-stock baseline',
  insufficient: (n, min) => `Insufficient comparable history${SEP}${plural(n, 'episode', 'episodes')}, ${min} needed`,
  noComparable: 'No comparable episodes in the search window',
  noMatured: 'No comparable episode has all its outcomes yet',
  pendingTitle: 'Pending outcomes',
  pending: (day, remaining) => `${formatDate(day)}${SEP}${plural(remaining, 'more session', 'more sessions')} until all outcomes are known`,
  more: 'Dated examples and matching rules',
  adjustedClose,
  exampleHeading: (day, dir, ppm, rvHundredths, trend, close) =>
    [formatDate(day), `${DIRECTION[dir]} ${percentText(ppm)}`, volumeText(rvHundredths), trend ? TREND[trend] : 'prior 20-session trend not available', adjustedClose(close)].join(SEP),
  outcome: (n, day, price, ppm) => [horizonText(n), formatDate(day), adjustedClose(price), percentText(ppm)].join(SEP),
  outcomeMissing: (n, day) => [horizonText(n), formatDate(day), 'no bar for this session'].join(SEP),
  ruleDirection: (bandPpm) => `Same price direction${SEP}flat means within ±${hundredthsText(halfAway(Math.abs(bandPpm), 100))}%`,
  ruleVolume: Object.freeze({
    high: (high, f) => `Full-session volume ${ratioHundredthsText(high)} the 20-session median or more, and ${factorText(f)}`,
    low: (low, f) => `Full-session volume ${ratioHundredthsText(low)} the 20-session median or less, and ${factorText(f)}`,
    ordinary: (low, high, f) => `Full-session volume between ${ratioHundredthsText(low + 1)} and ${ratioHundredthsText(high - 1)} the 20-session median, and ${factorText(f)}`,
  }),
  ruleMove: (tolHundredths) => `Daily move within ${hundredthsText(tolHundredths)} of this session's, in units of the prior 20-session standard deviation`,
  ruleTrend: 'Prior trend shown, not matched',
  ruleTrendGated: 'Same prior 20-session trend',
  ruleEpisodes: (cooldown) => `One episode per run${SEP}at least ${cooldown} sessions between episodes${SEP}most recent matured first`,
  ruleWindow: (years) => `Searched the ${plural(years, 'year', 'years')} before the session${SEP}prices adjusted by the source`,
  ruleExcluded: (continuing, suppressed, withoutFeatures) =>
    `Not counted: ${plural(continuing, 'continuing session', 'continuing sessions')}${SEP}${formatCount(suppressed)} within the cooldown${SEP}${plural(withoutFeatures, 'session', 'sessions')} without features`,
  ruleBaseline: (from, to, min) => `Same-stock baseline: the same rules without the volume condition, from ${formatDate(from)} to ${formatDate(to)}, at least ${min} episodes`,
  ruleVersion: (version, status) => `Rule ${version}${SEP}${status === 'validated' ? 'validated' : 'proposed, not validated'}`,
  caveat: 'Close-to-close price changes before costs, on daily prices adjusted by the source for splits, bonuses and similar actions. Not total returns, not trade results and not a forecast.',
});
