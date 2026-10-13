// The comparison rule: every threshold of the same-stock daily matcher, frozen at
// an availability instant before any outcome is computed. A rule is never edited:
// a change appends a new rule version to RULE_VERSIONS (PLAN_SLICE3.md).
import { ContractError } from './errors.js';
import { register, isRegistered } from './registry.js';
import { parseInstant } from './time.js';
import { checkShape, safeText, oneOf, instant } from './validate.js';
import { HISTORY_RECORD_FIELDS } from './history-codes.js';
import { historyInput, intIn } from './exact.js';

const KIND = 'ComparisonDefinition';
const ANY = Number.MAX_SAFE_INTEGER;

export const HISTORY_RULE_VERSION = 'hist-daily-1';

/** Every published rule version with its freeze instant. Append-only. */
export const RULE_VERSIONS = Object.freeze([
  Object.freeze({ ruleVersion: 'hist-daily-1', availableAt: '2026-10-13T00:00:00+05:30', status: 'proposed', note: 'first proposed rule' }),
]);

function boolean(field, value, id) {
  if (typeof value !== 'boolean') {
    throw new ContractError({ kind: KIND, field, code: 'bad_type', problem: 'value is not a boolean', got: value, id,
      expected: 'true or false', hint: 'Use a boolean.' });
  }
  return value;
}

function increasing(field, value, id) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ContractError({ kind: KIND, field, code: 'bad_type', problem: 'value is not a non-empty list', got: value, id,
      expected: 'a list of whole numbers >= 1', hint: 'Give at least one entry.' });
  }
  return value.map((n, i) => {
    intIn(KIND, `${field}[${i}]`, n, 1, ANY, id);
    if (i > 0 && n <= value[i - 1]) {
      throw new ContractError({ kind: KIND, field: `${field}[${i}]`, code: 'bad_enum', problem: 'entries are not strictly increasing', got: n, id,
        expected: `more than ${value[i - 1]}`, hint: 'List entries from smallest to largest, once each.' });
    }
    return n;
  });
}

/**
 * Validate a comparison rule. Unknown keys are refused at every level.
 * @param {object} rawInput see PROPOSED_COMPARISON for the shape
 */
export function makeComparisonDefinition(rawInput) {
  const { record, input } = historyInput(rawInput, KIND);
  if (record) return record;
  const F = HISTORY_RECORD_FIELDS.ComparisonDefinition;
  const id = checkShape(KIND, input, F.required, F.optional);
  const out = { kind: KIND, id: safeText(KIND, 'id', input.id, id) };
  out.ruleVersion = safeText(KIND, 'ruleVersion', input.ruleVersion, id);
  out.status = oneOf(KIND, 'status', input.status, ['proposed', 'validated'], id);
  out.priceBasis = oneOf(KIND, 'priceBasis', input.priceBasis, ['source_adjusted'], id);
  out.flatBandPpm = intIn(KIND, 'flatBandPpm', input.flatBandPpm, 1, 100000, id);

  const v = input.volume;
  checkShape(`${KIND}.volume`, v, ['baselineSessions', 'baselineSpanMax', 'statistic', 'highAtLeastHundredths', 'lowAtMostHundredths', 'toleranceFactor',
    'shortSessionBelowHundredths'], [], id);
  const baselineSessions = intIn(KIND, 'volume.baselineSessions', v.baselineSessions, 2, ANY, id);
  const low = intIn(KIND, 'volume.lowAtMostHundredths', v.lowAtMostHundredths, 0, 99, id);
  out.volume = {
    baselineSessions,
    baselineSpanMax: intIn(KIND, 'volume.baselineSpanMax', v.baselineSpanMax, baselineSessions, ANY, id),
    statistic: oneOf(KIND, 'volume.statistic', v.statistic, ['median'], id),
    highAtLeastHundredths: intIn(KIND, 'volume.highAtLeastHundredths', v.highAtLeastHundredths, 101, ANY, id),
    lowAtMostHundredths: low,
    toleranceFactor: intIn(KIND, 'volume.toleranceFactor', v.toleranceFactor, 1, ANY, id),
    shortSessionBelowHundredths: intIn(KIND, 'volume.shortSessionBelowHundredths', v.shortSessionBelowHundredths, 0, low - 1, id),
  };

  const m = input.move;
  checkShape(`${KIND}.move`, m, ['sigmaSessions', 'statistic', 'zToleranceHundredths'], [], id);
  out.move = {
    sigmaSessions: intIn(KIND, 'move.sigmaSessions', m.sigmaSessions, 2, out.volume.baselineSpanMax, id),
    statistic: oneOf(KIND, 'move.statistic', m.statistic, ['sample_sd'], id),
    zToleranceHundredths: intIn(KIND, 'move.zToleranceHundredths', m.zToleranceHundredths, 1, ANY, id),
  };

  const t = input.trend;
  checkShape(`${KIND}.trend`, t, ['sessions', 'bandHundredths', 'gate'], [], id);
  out.trend = {
    sessions: intIn(KIND, 'trend.sessions', t.sessions, 1, ANY, id),
    bandHundredths: intIn(KIND, 'trend.bandHundredths', t.bandHundredths, 0, ANY, id),
    gate: boolean('trend.gate', t.gate, id),
  };

  out.horizons = increasing('horizons', input.horizons, id);
  const e = input.episodes;
  checkShape(`${KIND}.episodes`, e, ['trigger', 'cooldownSessions'], [], id);
  out.episodes = {
    trigger: oneOf(KIND, 'episodes.trigger', e.trigger, ['enter'], id),
    cooldownSessions: intIn(KIND, 'episodes.cooldownSessions', e.cooldownSessions, 0, ANY, id),
  };
  const longest = out.horizons[out.horizons.length - 1];
  if (out.episodes.cooldownSessions < longest) {
    throw new ContractError({ kind: KIND, field: 'episodes.cooldownSessions', code: 'episode_invalid', id,
      problem: 'the cooldown is shorter than the longest horizon, so outcomes of consecutive episodes would overlap', got: out.episodes.cooldownSessions,
      expected: `at least ${longest}`, hint: 'Raise the cooldown or shorten the horizons.' });
  }

  const s = input.selection;
  checkShape(`${KIND}.selection`, s, ['sizes', 'order'], [], id);
  out.selection = { sizes: increasing('selection.sizes', s.sizes, id), order: oneOf(KIND, 'selection.order', s.order, ['most_recent_matured'], id) };

  const w = input.searchWindow;
  checkShape(`${KIND}.searchWindow`, w, ['calendarYears', 'fetchMarginDays'], [], id);
  out.searchWindow = {
    calendarYears: intIn(KIND, 'searchWindow.calendarYears', w.calendarYears, 1, 5, id),
    fetchMarginDays: intIn(KIND, 'searchWindow.fetchMarginDays', w.fetchMarginDays, 45, ANY, id),
  };

  const b = input.baseline;
  checkShape(`${KIND}.baseline`, b, ['removes', 'minSample', 'span'], [], id);
  out.baseline = {
    removes: oneOf(KIND, 'baseline.removes', b.removes, ['volume'], id),
    minSample: intIn(KIND, 'baseline.minSample', b.minSample, 1, ANY, id),
    span: oneOf(KIND, 'baseline.span', b.span, ['from_oldest_selected'], id),
  };

  out.availableAt = instant(KIND, 'availableAt', input.availableAt, id);
  const published = RULE_VERSIONS.find((r) => r.ruleVersion === out.ruleVersion);
  if (published && parseInstant(published.availableAt) !== parseInstant(out.availableAt)) {
    throw new ContractError({ kind: KIND, field: 'availableAt', code: 'bad_enum', id,
      problem: `rule ${out.ruleVersion} is frozen at ${published.availableAt}; a changed rule needs a new rule version`, got: out.availableAt,
      expected: published.availableAt, hint: 'Append a new entry to RULE_VERSIONS instead of moving a freeze instant.' });
  }
  if (input.note !== undefined) out.note = safeText(KIND, 'note', input.note, id);
  return register(out);
}

/** Accept a registered ComparisonDefinition or a plain rule input. */
export function asComparisonDefinition(value, where) {
  if (isRegistered(value) && value.kind === KIND) return value;
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && !isRegistered(value)) return makeComparisonDefinition(value);
  throw new ContractError({ kind: where.kind, field: where.field, code: 'bad_type', problem: 'definition is not a ComparisonDefinition', id: where.id,
    got: value && typeof value === 'object' ? value.kind ?? 'object' : value, expected: 'PROPOSED_COMPARISON or a makeComparisonDefinition() result',
    hint: 'Pass the rule the comparison is computed under.' });
}

/** The proposed rule hist-daily-1. Constants were chosen from counts only (PLAN_SLICE3.md). */
export const PROPOSED_COMPARISON = makeComparisonDefinition({
  id: 'comparison-hist-daily-1',
  ruleVersion: HISTORY_RULE_VERSION,
  status: 'proposed',
  priceBasis: 'source_adjusted',
  flatBandPpm: 2500,
  volume: { baselineSessions: 20, baselineSpanMax: 30, statistic: 'median', highAtLeastHundredths: 200, lowAtMostHundredths: 60, toleranceFactor: 2, shortSessionBelowHundredths: 40 },
  move: { sigmaSessions: 20, statistic: 'sample_sd', zToleranceHundredths: 100 },
  trend: { sessions: 20, bandHundredths: 50, gate: false },
  episodes: { trigger: 'enter', cooldownSessions: 5 },
  horizons: [1, 3, 5],
  selection: { sizes: [5, 10], order: 'most_recent_matured' },
  searchWindow: { calendarYears: 2, fetchMarginDays: 75 },
  baseline: { removes: 'volume', minSample: 20, span: 'from_oldest_selected' },
  availableAt: '2026-10-13T00:00:00+05:30',
  note: 'Thresholds chosen from session and episode counts only, before any outcome was computed (PLAN_SLICE3.md).',
});
