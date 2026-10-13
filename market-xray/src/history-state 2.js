// State rules for a HistoricalMatchSet, shared by evidenceState (evidence.js) and the
// comparison view. A match set is a daily comparison as of its reference session:
// stale once a later daily bar is final, partial when the search window has
// sessions without features, else historical. This module never imports evidence.js.
import { ContractError } from './errors.js';
import { parseInstant, istDate } from './time.js';
import { checkShape, safeInt, date } from './validate.js';
import { readArgs, assertKind } from './exact.js';

export const MATCH_SET_HISTORICAL_REASON = 'daily_comparison';

const POLICY_KEYS = ['maxDepthAgeMs', 'maxQuoteAgeMs', 'maxFuturesAgeMs', 'maxVolumeContextAgeMs', 'latestSessionDate', 'latestFinalBarDate'];
const AGE_KEYS = ['maxDepthAgeMs', 'maxQuoteAgeMs', 'maxFuturesAgeMs', 'maxVolumeContextAgeMs'];

function finalBarRequired(where) {
  return new ContractError({ kind: where, field: 'ctx.policy.latestFinalBarDate', code: 'ctx_required',
    problem: 'a daily comparison needs the latest session whose daily bar is final', got: undefined, expected: 'YYYY-MM-DD',
    hint: 'Pass latestFinalBarDate in the policy (never after latestSessionDate).' });
}

/**
 * Validate the policy keys the history functions use. Unknown keys are refused; the
 * dates may not be after the date of asOf, and latestFinalBarDate may not be after
 * latestSessionDate.
 */
export function readHistoryPolicy(where, policy, asOfMs, { needFinal = false } = {}) {
  checkShape(`${where}.policy`, policy, [], POLICY_KEYS);
  for (const key of AGE_KEYS) if (policy[key] !== undefined) safeInt(`${where}.policy`, key, policy[key], undefined, { min: 0 });
  const asOfDate = istDate(asOfMs);
  for (const key of ['latestSessionDate', 'latestFinalBarDate']) {
    if (policy[key] === undefined) continue;
    date(`${where}.policy`, key, policy[key]);
    if (policy[key] > asOfDate) {
      throw new ContractError({ kind: where, field: `ctx.policy.${key}`, code: 'time_order', problem: 'the policy date is after asOf', got: policy[key],
        expected: `on or before ${asOfDate}`, hint: 'When replaying history, pass the calendar as it stood at asOf.' });
    }
  }
  if (policy.latestFinalBarDate !== undefined && policy.latestSessionDate !== undefined && policy.latestFinalBarDate > policy.latestSessionDate) {
    throw new ContractError({ kind: `${where}.policy`, field: 'latestFinalBarDate', code: 'time_order', problem: 'the latest final daily bar is after the latest completed session',
      got: policy.latestFinalBarDate, expected: `on or before ${policy.latestSessionDate}`, hint: "A session's daily bar is final only after the session completes." });
  }
  if (needFinal && policy.latestFinalBarDate === undefined) throw finalBarRequired(where);
  return policy;
}

/** { code: 'stale' } when a later daily bar than the reference is final; else null. */
export function matchSetStaleReason(ms, policy) {
  if (typeof policy !== 'object' || policy === null || policy.latestFinalBarDate === undefined) throw finalBarRequired('matchSetState');
  date('matchSetState.policy', 'latestFinalBarDate', policy.latestFinalBarDate);
  return ms.reference.sessionDate < policy.latestFinalBarDate ? Object.freeze({ code: 'stale' }) : null;
}

/** { code: 'below_expected' } when some searched sessions had no features; else null. */
export function matchSetPartialReason(ms) {
  return ms.searchWindow.sessionsWithFeatures < ms.searchWindow.sessions ? Object.freeze({ code: 'below_expected' }) : null;
}

/**
 * State of a match set at asOfMs, first match wins: unavailable (not yet available),
 * stale, partial, historical.
 * @param {object} ms a HistoricalMatchSet
 * @param {{ asOfMs: number, policy: object }} ctx
 */
export function matchSetState(ms, ctx) {
  assertKind(ms, 'HistoricalMatchSet', 'matchSetState');
  const c = readArgs('matchSetState', ctx, ['asOfMs', 'policy']);
  if (!Number.isSafeInteger(c.asOfMs)) {
    throw new ContractError({ kind: 'matchSetState', field: 'ctx.asOfMs', code: 'bad_type', problem: 'asOfMs is not epoch milliseconds', got: c.asOfMs,
      expected: 'an integer such as parseInstant(asOf)', hint: 'Pass parseInstant(asOf).' });
  }
  let result;
  if (parseInstant(ms.availableAt) > c.asOfMs) result = { state: 'unavailable', reason: Object.freeze({ code: 'not_yet_available' }) };
  else {
    const stale = matchSetStaleReason(ms, c.policy);
    const partial = stale ? null : matchSetPartialReason(ms);
    if (stale) result = { state: 'stale', reason: stale };
    else if (partial) result = { state: 'partial', reason: partial };
    else result = { state: 'historical', reason: Object.freeze({ code: MATCH_SET_HISTORICAL_REASON }) };
  }
  return Object.freeze(result);
}
