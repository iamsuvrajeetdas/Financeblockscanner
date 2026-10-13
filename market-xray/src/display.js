// Display functions. Labels come only from the record kind, never from free text,
// so a chart zone can never read as "Buy orders" and an unknown participant never
// gains generated "institutional" wording. All output is plain text.
import { ContractError } from './errors.js';
import { assertRegistered } from './registry.js';
import { parseInstant, istDate, dayDiff, formatDate, formatHM, formatTimeRelative } from './time.js';
import { readCtx, evidenceState, assertStateResult, volumeRatio, bucketEnd, requireSelector, tickSizeOn, isKnownAsOf, DISPLAY_KINDS } from './evidence.js';
import {
  SEP, LABELS, TAGS, TEXT, MISSING_LABELS, STATUS, STATE_TEXT, PHASE_TEXT, reasonText, formatQuantityText, formatRupees,
  publishedText, institutionalPer, asOfText, currentAsOfText, confirmedText, estimatedFromText, windowText, ratioText,
  futuresContractText, futuresVolumeText, openInterestText, demoWith,
} from './text.js';
import { dailyComparisonText, staleComparisonText, HISTORY_TEXT } from './history-text.js';

function notDisplayable(subject, where) {
  return new ContractError({ kind: where, field: 'subject', code: 'not_display_kind', id: subject.id,
    problem: `${subject.kind} has no display line`, got: subject.kind, expected: 'an evidence record or Unavailable value',
    hint: 'Display its evidence records instead.' });
}

function snapshotSide(subject, side) {
  return side === 'bid' ? subject.bids : subject.asks;
}

/**
 * Validate ctx.selector: a snapshot needs one (unless `optional`, for whole-snapshot status),
 * and every other kind refuses one.
 */
function selectorFor(subject, selector, where, needIndex, optional = false) {
  if (subject.kind === 'LiquiditySnapshot') {
    if (optional && selector === undefined) return undefined;
    return requireSelector(subject, selector, where, { needIndex });
  }
  if (selector !== undefined) {
    throw new ContractError({ kind: where, field: 'ctx.selector', code: 'unknown_ctx_key', problem: 'a selector applies only to an order-book snapshot',
      got: subject.kind, id: subject.id, expected: 'no selector', hint: 'Remove the selector.' });
  }
  return undefined;
}

/**
 * Label for a subject. Snapshots need ctx.selector ({ side } is enough for the label).
 * @param {object} subject
 * @param {{ selector?: object }} [ctx]
 */
export function evidenceLabel(subject, ctx) {
  assertRegistered(subject, 'evidenceLabel');
  const c = readCtx('evidenceLabel', ctx);
  if (subject.kind !== 'LiquiditySnapshot') selectorFor(subject, c.selector, 'evidenceLabel', false);
  switch (subject.kind) {
    case 'LiquiditySnapshot': {
      const { side } = selectorFor(subject, c.selector, 'evidenceLabel', false);
      // "No visible … orders" only for a side that was observed empty, never for one the source cut off.
      if (snapshotSide(subject, side).length === 0 && !subject.coverage[side].truncated) return side === 'bid' ? LABELS.emptyBid : LABELS.emptyAsk;
      return side === 'bid' ? LABELS.bid : LABELS.ask;
    }
    case 'ChartZone': return LABELS.chartZone;
    case 'InstitutionalActivity':
      if (subject.activityType === 'holding') return LABELS.reportedHolding;
      if (subject.side === 'buy') return LABELS.reportedBuy;
      if (subject.side === 'sell') return LABELS.reportedSell;
      return LABELS.reportedTransaction;
    case 'VolumeProfile': return LABELS.tradedVolume;
    case 'Quote': return LABELS.now;
    case 'VolumeContext': return LABELS.volume;
    case 'InstrumentContext': return LABELS.futures;
    case 'HistoricalMatchSet': return LABELS.pastComparisons;
    case 'Unavailable': return MISSING_LABELS[subject.missingKind];
    default: throw notDisplayable(subject, 'evidenceLabel');
  }
}

const seg = (role, text) => Object.freeze({ role, text });
const unavailableSegments = (code) => [seg('status', TEXT.unavailable), seg('reason', reasonText(code))];

/**
 * Structured evidence line: { label, tag, segments: [{ role, text }] }.
 * A record not yet available at ctx.asOf shows only "Unavailable · not yet available at this time".
 * @param {object} subject
 * @param {{ asOf: string, selector?: object }} ctx
 */
export function evidenceParts(subject, ctx) {
  assertRegistered(subject, 'evidenceParts');
  const c = readCtx('evidenceParts', ctx, subject.kind === 'Unavailable' ? [] : ['asOf']);
  const asOfMs = c.asOf === undefined ? null : parseInstant(c.asOf);
  const rel = (time) => formatTimeRelative(parseInstant(time), asOfMs);
  const label = evidenceLabel(subject, c.selector === undefined ? {} : { selector: c.selector });
  let tag = null;
  let segments;
  if (subject.kind !== 'Unavailable' && !isKnownAsOf(subject, c.asOf)) {
    if (subject.kind === 'LiquiditySnapshot') selectorFor(subject, c.selector, 'evidenceParts', false);
    return Object.freeze({ label, tag, segments: Object.freeze(unavailableSegments('not_yet_available')) });
  }
  switch (subject.kind) {
    case 'LiquiditySnapshot': {
      const { side } = selectorFor(subject, c.selector, 'evidenceParts', false);
      const levels = snapshotSide(subject, side);
      if (levels.length === 0) {
        if (subject.coverage[side].truncated) {
          segments = [...unavailableSegments('truncated'), seg('time', asOfText(rel(subject.exchangeTime)))];
          break;
        }
        tag = TAGS.visible;
        segments = [seg('tag', tag), seg('time', asOfText(rel(subject.exchangeTime)))];
        break;
      }
      const full = selectorFor(subject, c.selector, 'evidenceParts', true);
      const level = levels[full.index];
      if (level === undefined) {
        throw new ContractError({ kind: 'evidenceParts', field: 'ctx.selector.index', code: 'not_a_level', id: subject.id,
          problem: 'selector index is out of range', got: full.index, expected: `0-${levels.length - 1}`, hint: 'Pick an existing level.' });
      }
      tag = TAGS.visible;
      segments = [seg('tag', tag), seg('quantity', formatQuantityText(level.quantity, subject.unit)), seg('time', asOfText(rel(subject.exchangeTime)))];
      break;
    }
    case 'ChartZone':
      tag = TAGS.estimated;
      segments = [seg('tag', tag), seg('rule', subject.ruleVersion), seg('time', confirmedText(rel(subject.confirmedAt)))];
      break;
    case 'InstitutionalActivity': {
      tag = TAGS.reported;
      segments = [seg('tag', tag), seg('participant', subject.participant)];
      if (subject.classification.value === 'institutional') segments.push(seg('classification', institutionalPer(subject.classification.source)));
      const lag = dayDiff(subject.eventDate, istDate(parseInstant(subject.publishedAt)));
      segments.push(seg('date', formatDate(subject.eventDate)), seg('lag', publishedText(lag)));
      break;
    }
    case 'VolumeProfile': {
      tag = subject.method === 'exact' ? TAGS.exact : estimatedFromText(subject.resolution);
      const startMs = parseInstant(subject.window.start);
      const endMs = parseInstant(subject.window.end);
      segments = [seg('tag', tag), seg('window', windowText(istDate(endMs), formatHM(startMs), formatHM(endMs)))];
      break;
    }
    case 'Quote': {
      const scale = Math.max(subject.lastPrice.scale, tickSizeOn(subject.instrument, istDate(parseInstant(subject.exchangeTime))).scale);
      segments = [seg('price', formatRupees(subject.lastPrice, scale)), seg('time', asOfText(rel(subject.exchangeTime)))];
      break;
    }
    case 'VolumeContext': {
      const ratio = volumeRatio(subject);
      if (ratio.status === 'ok') {
        const end = bucketEnd(subject.sessionDate, subject.numeratorBucket);
        segments = [seg('ratio', ratioText(ratio.tenths)), seg('baseline', subject.baselineMethod), seg('time', asOfText(formatTimeRelative(end, asOfMs)))];
      } else {
        segments = [seg('status', TEXT.volumeUnavailable), seg('reason', reasonText(ratio.reasonCode))];
      }
      break;
    }
    case 'InstrumentContext':
      segments = [
        seg('contract', futuresContractText(subject.futures.underlying, subject.futures.expiry)),
        seg('volume', futuresVolumeText(subject.volume.value, subject.volume.unit)),
        seg('openInterest', openInterestText(subject.openInterest.value, subject.openInterest.unit)),
        seg('time', asOfText(rel(subject.observedAt))),
      ];
      break;
    case 'HistoricalMatchSet':
      segments = [
        seg('basis', dailyComparisonText(subject.reference.sessionDate)),
        seg('count', HISTORY_TEXT.found(subject.counts.found, subject.counts.matured, subject.counts.pending)),
      ];
      break;
    case 'Unavailable':
      segments = unavailableSegments(subject.reasonCode);
      break;
    default:
      throw notDisplayable(subject, 'evidenceParts');
  }
  return Object.freeze({ label, tag, segments: Object.freeze(segments) });
}

/** The evidence line: segment texts joined with " · ". */
export function evidenceLine(subject, ctx) {
  return evidenceParts(subject, ctx).segments.map((s) => s.text).join(SEP);
}

function timeOfState(subject) {
  if (subject.kind === 'LiquiditySnapshot' || subject.kind === 'Quote') return parseInstant(subject.exchangeTime);
  if (subject.kind === 'InstrumentContext') return parseInstant(subject.observedAt);
  if (subject.kind === 'VolumeContext') return bucketEnd(subject.sessionDate, subject.numeratorBucket);
  return null;
}

/**
 * Visible wording for an evidenceState result. Empty for a current depth or quote,
 * whose status is "Live" (observed) or "Demo data" (synthetic). `stateResult` must
 * be what evidenceState() returned for this same subject.
 */
export function stateText(stateResult, subject, ctx) {
  assertRegistered(subject, 'stateText');
  if (!DISPLAY_KINDS.includes(subject.kind)) throw notDisplayable(subject, 'stateText');
  assertStateResult(stateResult, subject, 'stateText');
  const c = readCtx('stateText', ctx, ['asOf']);
  const selector = selectorFor(subject, c.selector, 'stateText', false, true);
  const asOfMs = parseInstant(c.asOf);
  const { state, reason } = stateResult;
  switch (state) {
    case 'current':
      if (subject.kind === 'LiquiditySnapshot' && subject.sessionPhase === 'unknown') return currentAsOfText(formatTimeRelative(timeOfState(subject), asOfMs));
      if (subject.kind === 'ChartZone') return STATUS.activeZone;
      if (subject.kind === 'InstrumentContext' || subject.kind === 'VolumeContext') return currentAsOfText(formatTimeRelative(timeOfState(subject), asOfMs));
      return '';
    case 'historical':
      if (subject.kind === 'HistoricalMatchSet') return dailyComparisonText(subject.reference.sessionDate);
      if (subject.kind === 'VolumeProfile') {
        const startMs = parseInstant(subject.window.start);
        const endMs = parseInstant(subject.window.end);
        return STATE_TEXT.historical(windowText(istDate(endMs), formatHM(startMs), formatHM(endMs)));
      }
      return STATE_TEXT.historical(formatDate(subject.eventDate));
    case 'stale':
      if (reason.code === 'market_closed') return STATE_TEXT.marketClosed(formatTimeRelative(timeOfState(subject), asOfMs));
      if (subject.kind === 'HistoricalMatchSet') return staleComparisonText(subject.reference.sessionDate);
      return STATE_TEXT.stale(formatTimeRelative(timeOfState(subject), asOfMs));
    case 'partial': {
      if (subject.kind === 'HistoricalMatchSet') return STATE_TEXT.partial(subject.searchWindow.sessionsWithFeatures, subject.searchWindow.sessions, 'sessions');
      if (subject.kind === 'VolumeProfile') {
        return STATE_TEXT.partial(subject.coveredQuantity.value, subject.totalQuantity.value, subject.totalQuantity.unit);
      }
      if (subject.kind === 'LiquiditySnapshot') {
        const sides = reason.sides.map((side) => ({ side, ...subject.coverage[side] }));
        // The selected side's own counts read plainly; any other side is named, so a complete side never shows another side's gap.
        if (selector !== undefined && sides.length === 1 && sides[0].side === selector.side) {
          return STATE_TEXT.partial(sides[0].observed, sides[0].expected, sides[0].unit);
        }
        return STATE_TEXT.partialSides(sides);
      }
      return STATE_TEXT.partial(subject.coverage.observed, subject.coverage.expected, subject.coverage.unit);
    }
    case 'expired':
      return STATE_TEXT.expired(istDate(parseInstant(reason.at)));
    case 'superseded':
      return STATE_TEXT.superseded(reason.supersedingVersion);
    case 'unavailable':
      return reason.code === 'withdrawn' ? STATE_TEXT.withdrawn() : STATE_TEXT.unavailable(reason.code);
    default:
      throw new ContractError({ kind: 'stateText', field: 'state', code: 'bad_enum', problem: 'unknown state', got: state,
        expected: 'an evidenceState result', hint: 'Pass the object returned by evidenceState().' });
  }
}

/**
 * Status parts: { status, demo, stateText }. "Live" only for a current observed quote,
 * or a current observed order-book snapshot in continuous trading or without a phase;
 * an auction or post-close book reads "Live · <phase>" and an unknown phase "As of <time>".
 * Synthetic subjects always say "Demo data". For a snapshot, ctx.selector judges
 * coverage on the selected side only.
 * @param {object} subject
 * @param {{ asOf: string, policy: object, related?: object[], selector?: object }} ctx
 */
export function statusParts(subject, ctx) {
  assertRegistered(subject, 'statusParts');
  const c = readCtx('statusParts', ctx, ['asOf', 'policy']);
  const selector = selectorFor(subject, c.selector, 'statusParts', false, true);
  const stateCtx = { asOf: c.asOf, policy: c.policy };
  if (c.related !== undefined) stateCtx.related = c.related;
  if (selector !== undefined) stateCtx.selector = selector;
  const state = evidenceState(subject, stateCtx);
  const text = stateText(state, subject, { asOf: c.asOf, ...(selector ? { selector } : {}) });
  let status;
  if (state.demo) {
    status = state.state === 'current' ? STATUS.demo : demoWith(text);
  } else if (state.state === 'current' && subject.kind === 'Quote') {
    status = STATUS.live;
  } else if (state.state === 'current' && subject.kind === 'LiquiditySnapshot') {
    status = bookLiveStatus(subject, text);
  } else {
    status = text;
  }
  return Object.freeze({ status, demo: state.demo, stateText: text });
}

/** Status of a current observed book. A closed book never reaches here: it is stale (market_closed). */
function bookLiveStatus(snapshot, text) {
  const phase = snapshot.sessionPhase;
  if (phase === undefined || phase === 'continuous') return STATUS.live;
  if (phase === 'unknown') return text;
  return STATE_TEXT.livePhase(phase);
}

export function displayStatus(subject, ctx) {
  return statusParts(subject, ctx).status;
}

export { SEP };
