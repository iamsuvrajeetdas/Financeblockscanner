// The screen view of a ComparisonResult: plain strings only, deep-frozen, for the
// demo detail and the live lookup alike. It decides nothing about matching; it
// words what the result holds, with the state of its matched set at asOf.
import { ContractError } from './errors.js';
import { isRegistered, deepFreeze } from './registry.js';
import { parseInstant } from './time.js';
import { SEP, TEXT, reasonText, demoWith } from './text.js';
import { HISTORY_REASON_TEXT } from './history-reasons.js';
import { readArgs } from './exact.js';
import { matchSetState, readHistoryPolicy } from './history-state.js';
import {
  HISTORY_TEXT as H, percentText, dailyComparisonText, staleComparisonText, partialComparisonText,
} from './history-text.js';

const reasonWords = (code) => HISTORY_REASON_TEXT[code] ?? reasonText(code);
const unavailableText = (code) => `${TEXT.unavailable}${SEP}${reasonWords(code)}`;

function summaryRows(summary) {
  const counts = summary.horizons.map((h) => H.counts(h.higher, h.lower, h.flat, h.available, summary.n));
  const median = summary.horizons.map((h) => (h.available === 0 ? H.noClose : percentText(h.medianPpm)));
  const range = summary.horizons.map((h) => (h.available === 0 ? H.noClose : H.range(percentText(h.minPpm), percentText(h.maxPpm))));
  return [{ label: H.rowCounts, cells: counts }, { label: H.rowMedian, cells: median }, { label: H.rowRange, cells: range }];
}

function volumeRule(rules, regime) {
  const v = rules.volume;
  if (regime === 'high') return H.ruleVolume.high(v.highAtLeastHundredths, v.toleranceFactor);
  if (regime === 'low') return H.ruleVolume.low(v.lowAtMostHundredths, v.toleranceFactor);
  return H.ruleVolume.ordinary(v.lowAtMostHundredths, v.highAtLeastHundredths, v.toleranceFactor);
}

/**
 * View of a comparison at asOf.
 * @param {object} result a registered ComparisonResult
 * @param {{ asOf: string, policy: object }} ctx policy.latestFinalBarDate is required for an available result
 */
export function comparisonView(result, ctx) {
  const where = 'comparisonView';
  if (!isRegistered(result) || result.kind !== 'ComparisonResult') {
    throw new ContractError({ kind: where, field: 'result', code: 'unvalidated_record', problem: 'value is not a ComparisonResult built by compareHistory()',
      got: result && typeof result === 'object' ? result.kind ?? 'object' : result, expected: 'a registered ComparisonResult',
      hint: 'Pass the compareHistory() result, or revive JSON with reviveComparisonResult().' });
  }
  const c = readArgs(where, ctx, ['asOf', 'policy']);
  const asOfMs = parseInstant(c.asOf, { kind: where, field: 'ctx.asOf' });
  if (parseInstant(result.availableAt) > asOfMs) {
    throw new ContractError({ kind: where, field: 'ctx.asOf', code: 'time_order', problem: 'the comparison became available after asOf', id: result.id,
      got: c.asOf, expected: `at or after ${result.availableAt}`, hint: 'Show a comparison only once it is available.' });
  }
  const available = result.status === 'ok';
  const policy = readHistoryPolicy(where, c.policy, asOfMs, { needFinal: available });
  const demo = result.provenance === 'synthetic';
  const withDemo = (text) => (demo ? demoWith(text) : text);
  if (!available) {
    const missing = unavailableText(result.reasonCode);
    return deepFreeze({ available: false, demo, status: withDemo(missing), missing });
  }

  const ms = result.matched;
  const ref = ms.reference;
  const state = matchSetState(ms, { asOfMs, policy });
  let stateLine;
  if (state.state === 'unavailable') stateLine = unavailableText(state.reason.code);
  else if (state.state === 'stale') stateLine = staleComparisonText(ref.sessionDate);
  else if (state.state === 'partial') stateLine = partialComparisonText(ms.searchWindow.sessionsWithFeatures, ms.searchWindow.sessions);
  else stateLine = dailyComparisonText(ref.sessionDate);

  const f = result.reference.features;
  const win = ms.searchWindow;
  const outcomeOf = new Map(result.outcomes.map((o) => [o.episodeId, o]));
  const episodeOf = new Map(ms.episodes.map((e) => [e.id, e]));
  const selections = result.summaries.selections;
  const largest = ms.selected[ms.selected.length - 1];
  const rules = result.rules;

  const tables = ms.counts.matured === 0 ? [] : selections.map(({ size, summary }) => ({
    title: H.last(size), note: H.shown(Math.min(size, ms.counts.matured), size), rows: summaryRows(summary),
  }));
  let empty = null;
  if (ms.counts.found === 0) empty = H.noComparable;
  else if (ms.counts.matured === 0) empty = H.noMatured;

  const baseline = result.baselineStatus === 'sufficient'
    ? { title: H.baseline(result.baselineCount, result.baselineSpan.from), rows: summaryRows(result.summaries.baseline) }
    : { title: H.baselineTitle, missing: H.insufficient(result.baselineCount, rules.baseline.minSample) };

  const pending = ms.episodes.filter((e) => e.status === 'pending').reverse().map((e) => H.pending(e.sessionDate, e.remaining));
  const examples = largest.ids.map((id) => {
    const e = episodeOf.get(id);
    const o = outcomeOf.get(id);
    return {
      heading: H.exampleHeading(e.sessionDate, e.direction, o.reference.returnPpm, e.rvHundredths, e.trendCategory, o.reference.close),
      outcomes: o.horizons.map((h) => (h.status === 'ok' ? H.outcome(h.sessions, h.sessionDate, h.close, h.returnPpm) : H.outcomeMissing(h.sessions, h.sessionDate))),
    };
  });

  return deepFreeze({
    available: true,
    demo,
    status: withDemo(stateLine),
    reference: H.reference(f.direction, f.returnPpm, f.rvHundredths, f.zHundredths, f.trend === null ? null : f.trend.category),
    barNotFinal: policy.latestSessionDate !== undefined && policy.latestSessionDate > result.referenceDate ? H.barNotFinal(policy.latestSessionDate) : null,
    excluded: result.excludedSessions.length > 0 ? H.excluded(result.excludedSessions) : null,
    searched: H.searched(win.firstWithFeatures ?? win.from, win.lastWithFeatures ?? win.to, win.sessionsWithFeatures, win.sessions),
    found: H.found(ms.counts.found, ms.counts.matured, ms.counts.pending),
    columns: rules.horizons.map((n) => H.horizon(n)),
    tables,
    empty,
    baseline,
    pendingTitle: H.pendingTitle,
    pending,
    moreLabel: H.more,
    examples,
    rules: [
      H.ruleDirection(rules.flatBandPpm),
      volumeRule(rules, ref.volumeRegime),
      H.ruleMove(rules.move.zToleranceHundredths),
      rules.trend.gate ? H.ruleTrendGated : H.ruleTrend,
      H.ruleEpisodes(rules.episodes.cooldownSessions),
      H.ruleWindow(rules.searchWindow.calendarYears),
      H.ruleExcluded(ms.counts.continuingSessions, ms.counts.suppressedByCooldown, win.sessions - win.sessionsWithFeatures),
      H.ruleBaseline(result.baselineSpan.from, result.baselineSpan.to, rules.baseline.minSample),
      H.ruleVersion(result.ruleVersion, result.definitionStatus),
    ],
    caveat: H.caveat,
  });
}
