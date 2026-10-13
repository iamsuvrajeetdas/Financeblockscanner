// View model for the slice 2 screen. It turns SetupCandidate records into frozen plain
// objects of display strings. Every evidence string comes from a slice 1 display
// function (labels, evidence segments, statuses, levels, availability wording); this
// module only joins them and adds interface words from copy.js. The evidence sections
// come from ./sections.js, shared with the live lookup, and Past comparisons from
// comparisonView (slice 3). No DOM, no clock.
import {
  ContractError, isRegistered, evidenceLabel, evidenceParts, evidenceState, formatLevel,
  availabilityText, primaryLevel, comparePrice, parseInstant, istDate, instrumentKey,
  formatDate, formatTimeRelative,
} from '../src/index.js';
import { SEP, STATUS, TEXT, demoWith } from '../src/text.js';
import { isUnsafeChar } from '../src/errors.js';
import { comparisonView } from '../src/comparison-display.js';
import { COPY } from './copy.js';
import {
  joinSegments, segmentText, evidenceOf, versionsFor, stateCtx, statusFor, nonCurrentStateText, primaryRecord, pick, nowBlock,
  latestReports, titleFor, missingSection, ordersSection, zonesSection, reportedSection, tradedSection, lineSection, notLoaded,
} from './sections.js';

/** Each side shows at most this many setups. */
export const SIDE_CAP = 5;
export const DIRECTIONS = Object.freeze(['buying', 'selling']);
export const MAX_QUERY_LENGTH = 40;

// ---------------------------------------------------------------- input

function fail(where, field, code, problem, got, expected, hint) {
  return new ContractError({ kind: where, field, code, problem, got, expected, hint });
}

function readInput(where, input, required, optional) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw fail(where, 'input', 'bad_type', 'input must be an object', input, `{ ${required.join(', ')} }`, 'Pass one object.');
  }
  for (const key of Object.keys(input)) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw fail(where, key, 'unknown_ctx_key', 'unknown input key', key, [...required, ...optional].join(' | '), 'Remove the key.');
    }
  }
  for (const key of required) {
    if (input[key] === undefined) throw fail(where, key, 'ctx_required', 'a required input is missing', undefined, key, `Pass ${key}.`);
  }
  const asOfMs = parseInstant(input.asOf);
  if (typeof input.policy !== 'object' || input.policy === null) {
    throw fail(where, 'policy', 'bad_type', 'policy must be an object', input.policy, 'a freshness policy', 'Pass PROPOSED_POLICY plus latestSessionDate.');
  }
  if (!isRegistered(input.registry) || !Array.isArray(input.registry.sources)) {
    throw fail(where, 'registry', 'ctx_required', 'a source registry is required', input.registry, 'SOURCE_REGISTRY or makeSourceRegistry()', 'Pass the registry in use.');
  }
  return { asOf: input.asOf, asOfMs, policy: input.policy, registry: input.registry };
}

function assertSetup(where, setup, env, field = 'setup') {
  if (!isRegistered(setup) || setup.kind !== 'SetupCandidate') {
    throw fail(where, field, 'unvalidated_record', 'not a SetupCandidate built by makeSetupCandidate()', setup?.kind ?? setup,
      'a SetupCandidate record', 'Build setups with makeSetupCandidate() or reviveRecord().');
  }
  if (parseInstant(setup.asOf) > env.asOfMs) {
    throw fail(where, field, 'time_order', 'the setup was built after the screen time', `${setup.id} at ${setup.asOf}`,
      `at or before ${env.asOf}`, 'Render a screen at or after the setup time.');
  }
  // A report checked when the setup was built may be corrected or withdrawn by the screen
  // time; its old price must not stay the primary level, so the setup is refused, as
  // makeSetupCandidate refuses one built from a replaced report.
  const primary = primaryRecord(setup);
  if (primary.kind === 'InstitutionalActivity') {
    const state = evidenceState(primary, { asOf: env.asOf, policy: env.policy, related: versionsFor(setup, primary) });
    if (state.state === 'superseded' || state.state === 'unavailable') {
      throw fail(where, field, 'invalid_primary', `the reported primary record is ${state.state} at the screen time`, `${primary.id}: ${state.reason.code}`,
        'the current version of the report', 'Rebuild the setup at the screen time.');
    }
  }
}

/**
 * Search text as shown back to the user: upper-cased, without control, bidi or invisible
 * format characters, trimmed, and at most MAX_QUERY_LENGTH characters after upper-casing.
 */
export function normalizeQuery(query) {
  if (query === undefined || query === null) return '';
  if (typeof query !== 'string') throw fail('buildScreen', 'query', 'bad_type', 'query must be text', query, 'a string', 'Pass the search text.');
  const safe = Array.from(query.toUpperCase()).filter((ch) => !isUnsafeChar(ch.codePointAt(0))).join('').trim();
  return Array.from(safe).slice(0, MAX_QUERY_LENGTH).join('');
}

// ---------------------------------------------------------------- helpers

function deepFreeze(value) {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------- blocks shared by row and detail

function primaryBlock(setup, env) {
  const record = primaryRecord(setup);
  const selector = setup.primary.selector;
  const parts = evidenceParts(record, { asOf: env.asOf, ...(selector === undefined ? {} : { selector }) });
  return {
    recordId: record.id,
    recordKind: record.kind,
    liveness: setup.primaryLevel.liveness,
    label: parts.label,
    level: formatLevel(setup.primaryLevel),
    line: joinSegments(parts.segments),
    status: statusFor(env, setup, record, selector),
  };
}

/**
 * The row's volume line. A ratio shows only while its context is current, always with
 * the time it is as of, so a ratio from an earlier bucket or session never reads as
 * now; a stale or partial context shows its state, and the detail keeps the full line.
 */
function volumeText(setup, env) {
  const context = pick(setup, 'VolumeContext') ?? notLoaded(setup, 'VolumeContext', env);
  if (context.kind === 'Unavailable') return `${evidenceLabel(context)}${SEP}${joinSegments(evidenceParts(context, {}).segments)}`;
  const parts = evidenceParts(context, { asOf: env.asOf });
  const ratio = segmentText(parts, 'ratio');
  if (ratio === null) return joinSegments(parts.segments);
  const state = nonCurrentStateText(env, setup, context);
  return state === '' ? `${parts.label} ${ratio}${SEP}${segmentText(parts, 'time')}` : `${parts.label}${SEP}${state}`;
}

/** "Chart data only" when a chart zone is the primary and no order-book or reported record exists. */
function chartOnlyNote(setup, env) {
  if (primaryRecord(setup).kind !== 'ChartZone') return null;
  if (setup.evidence.some((e) => e.kind === 'LiquiditySnapshot' || e.kind === 'InstitutionalActivity')) return null;
  return availabilityText('chart', 'chart_only', env.registry);
}

function rowFor(setup, env) {
  return {
    id: setup.id,
    symbol: setup.instrument.symbol,
    direction: setup.direction,
    demo: setup.provenance === 'synthetic',
    now: nowBlock(setup, env),
    primary: primaryBlock(setup, env),
    chartOnly: chartOnlyNote(setup, env),
    volume: volumeText(setup, env),
  };
}

// ---------------------------------------------------------------- screen

/**
 * The home screen: header, coverage, two capped sides and the sector line.
 * @param {{ asOf: string, policy: object, registry: object, setups: object[], query?: string }} input
 */
export function buildScreen(input) {
  const env = readInput('buildScreen', input, ['asOf', 'policy', 'registry', 'setups'], ['query']);
  if (!Array.isArray(input.setups)) throw fail('buildScreen', 'setups', 'bad_type', 'setups must be a list', input.setups, 'SetupCandidate records', 'Pass a list.');
  const ids = new Set();
  input.setups.forEach((s, i) => {
    assertSetup('buildScreen', s, env, `setups[${i}]`);
    if (ids.has(s.id)) throw fail('buildScreen', `setups[${i}]`, 'bad_enum', 'two setups share an id', s.id, 'unique setup ids', 'Give each setup its own id.');
    ids.add(s.id);
  });
  const query = normalizeQuery(input.query);
  const fixtureMode = env.registry.mode === 'fixture';
  if (fixtureMode && input.setups.some((s) => s.provenance !== 'synthetic')) {
    throw fail('buildScreen', 'setups', 'bad_enum', 'a fixture-mode registry was given an observed setup', 'observed', 'synthetic setups only',
      'Use a live registry for observed data.');
  }
  // Demo wording follows the data: any synthetic setup makes the whole screen a demo.
  const demo = fixtureMode || input.setups.some((s) => s.provenance === 'synthetic');
  const words = demo ? COPY.demoWords : COPY.realWords;
  const sides = DIRECTIONS.map((direction) => {
    const inScope = input.setups.filter((s) => s.direction === direction && (query === '' || s.instrument.symbol.includes(query)));
    const rows = inScope.slice(0, SIDE_CAP).map((s) => rowFor(s, env));
    let note = null;
    let action = null;
    if (rows.length === 0) {
      note = query === '' ? words.emptySide : words.noMatch(query);
      if (query !== '') action = { kind: 'clear-search', label: COPY.clearSearch };
    } else if (inScope.length > SIDE_CAP) {
      note = words.moreThanCap(inScope.length - SIDE_CAP);
    }
    return { direction, heading: COPY.sides[direction], count: rows.length, countText: words.sideCount(rows.length), rows, note, action };
  });
  const observedSources = env.registry.sources.filter((s) => s.connection === 'observed').length;
  return deepFreeze({
    header: {
      mode: demo ? STATUS.demo : null,
      when: `${formatDate(istDate(env.asOfMs))}${SEP}${formatTimeRelative(env.asOfMs, env.asOfMs)} ${COPY.timeZone}`,
      // No gates, ranking or scan exist yet, in any mode; this line is always visible.
      notice: words.notice,
    },
    query,
    coverage: {
      summary: words.coverageSummary(input.setups.length),
      lines: [...(demo ? [COPY.coverageDemo] : []), ...(observedSources === 0 ? [COPY.coverageNoRealSource] : [])],
      sourcesTitle: COPY.coverageSourcesTitle,
      sources: env.registry.sources.map((s) => ({ id: s.id, name: COPY.sourceNames[s.id] ?? s.id, state: COPY.connection[s.connection] })),
    },
    sides,
    sectors: [COPY.sectorsLabel, TEXT.unavailable, COPY.sectorsReason].join(SEP),
  });
}

// ---------------------------------------------------------------- detail

const KIND_ORDER = Object.freeze({ Quote: 0, LiquiditySnapshot: 1, ChartZone: 2, InstitutionalActivity: 3 });

/** Highest first by the top of the level, then by its bottom, then Now, book, zone, report. */
function compareLevels(a, b) {
  return comparePrice(b.high, a.high) || comparePrice(b.low, a.low) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
}

/**
 * Every priced record on the stock as its own labelled entry: Now, the primary level,
 * each chart zone and each report at its latest version (withdrawn reports add none).
 * Non-primary order-book levels stay in the Visible orders section.
 */
function levelsList(setup, env) {
  const items = [];
  const add = (kind, low, high, price, what, liveness, flags = {}) => items.push({ kind, low, high, price, what, liveness, primary: false, now: false, ...flags });
  const quote = pick(setup, 'Quote');
  if (quote !== undefined && quote.kind === 'Quote') {
    const parts = evidenceParts(quote, { asOf: env.asOf });
    const price = segmentText(parts, 'price');
    if (price !== null) add('Quote', quote.lastPrice, quote.lastPrice, price, [parts.label, nonCurrentStateText(env, setup, quote)].filter(Boolean).join(SEP), 'now', { now: true });
  }
  const primary = primaryRecord(setup);
  const selector = setup.primary.selector;
  const primaryParts = evidenceParts(primary, { asOf: env.asOf, ...(selector ? { selector } : {}) });
  add(primary.kind, setup.primaryLevel.low, setup.primaryLevel.high, formatLevel(setup.primaryLevel),
    [primaryParts.label, primary.kind === 'InstitutionalActivity' ? null : primaryParts.tag, nonCurrentStateText(env, setup, primary, selector), COPY.primaryMarker]
      .filter(Boolean).join(SEP), setup.primaryLevel.liveness, { primary: true });
  for (const zone of evidenceOf(setup, 'ChartZone')) {
    if (zone.kind !== 'ChartZone' || zone === primary) continue;
    const level = primaryLevel(zone);
    const parts = evidenceParts(zone, { asOf: env.asOf });
    add('ChartZone', level.low, level.high, formatLevel(level), [parts.label, parts.tag, nonCurrentStateText(env, setup, zone)].filter(Boolean).join(SEP), level.liveness);
  }
  for (const latest of latestReports(setup, env)) {
    if (latest === primary || latest.price === undefined || latest.status === 'withdrawn') continue;
    const level = primaryLevel(latest);
    const parts = evidenceParts(latest, { asOf: env.asOf });
    add('InstitutionalActivity', level.low, level.high, formatLevel(level), [parts.label, nonCurrentStateText(env, setup, latest)].filter(Boolean).join(SEP), level.liveness);
  }
  // Array.prototype.sort is stable, so full ties keep evidence order.
  items.sort(compareLevels);
  return items.map(({ kind, low, high, ...rest }) => rest);
}

/**
 * Optional history for the detail: a ComparisonResult for this stock, or an Unavailable
 * value for HistoricalMatchSet. Refused when unregistered, of another kind, for another
 * stock, available after the screen time, or of another provenance than the setup.
 */
function readHistory(where, value, setup, env) {
  if (value === undefined) return undefined;
  if (!isRegistered(value)) {
    throw fail(where, 'history', 'unvalidated_record', 'history was not built by compareHistory() or unavailable()', value?.kind ?? value,
      'a ComparisonResult or an Unavailable value for HistoricalMatchSet', 'Pass history through reviveComparisonResult() at a JSON boundary.');
  }
  const isResult = value.kind === 'ComparisonResult';
  const isMissing = value.kind === 'Unavailable' && value.missingKind === 'HistoricalMatchSet';
  if (!isResult && !isMissing) {
    throw fail(where, 'history', 'bad_enum', 'history is not a comparison result', value.kind, 'ComparisonResult | Unavailable(HistoricalMatchSet)',
      'Pass the value compareHistory() returned.');
  }
  if (isResult && instrumentKey(value.instrument) !== instrumentKey(setup.instrument)) {
    throw fail(where, 'history', 'instrument_mismatch', 'history belongs to another stock', value.instrument.symbol, setup.instrument.symbol, "Pass the stock's own history.");
  }
  if (isResult && parseInstant(value.availableAt) > env.asOfMs) {
    throw fail(where, 'history', 'time_order', 'history became available after the screen time', value.availableAt, `at or before ${env.asOf}`,
      'Render at or after the history time.');
  }
  if (value.provenance !== setup.provenance) {
    throw fail(where, 'history', 'bad_enum', 'history provenance differs from the setup', value.provenance, setup.provenance, 'Keep demo and observed data apart.');
  }
  if (env.registry.mode === 'fixture' && value.provenance === 'observed') {
    throw fail(where, 'history', 'bad_enum', 'a fixture-mode registry was given observed history', 'observed', 'synthetic history only',
      'Use a live registry for observed data.');
  }
  return value;
}

/** Past comparisons: the comparison view, or the typed absence when there is none. */
function historySection(setup, env, history) {
  if (history === undefined || history.kind === 'Unavailable') return missingSection('history', setup, env, history === undefined ? [] : [history]);
  const view = comparisonView(history, { asOf: env.asOf, policy: env.policy });
  if (!view.available) return { key: 'history', title: titleFor('history'), missing: view.missing, status: view.status };
  return { key: 'history', title: titleFor('history'), status: view.status, history: view };
}

/**
 * The detail for one setup: the same primary level as its row, every level on the
 * stock, and one section per evidence kind, each saying plainly when it is missing.
 * @param {object} setup
 * @param {{ asOf: string, policy: object, registry: object, history?: object }} input
 */
export function buildDetail(setup, input) {
  const env = readInput('buildDetail', input, ['asOf', 'policy', 'registry'], ['history']);
  assertSetup('buildDetail', setup, env);
  const history = readHistory('buildDetail', input.history, setup, env);
  return deepFreeze({
    id: setup.id,
    symbol: setup.instrument.symbol,
    direction: setup.direction,
    directionText: COPY.directionSetup[setup.direction],
    demo: setup.provenance === 'synthetic' ? demoWith(COPY.detailDemoNote) : null,
    now: nowBlock(setup, env),
    primary: primaryBlock(setup, env),
    levels: levelsList(setup, env),
    sections: [
      ordersSection(setup, env),
      zonesSection(setup, env),
      reportedSection(setup, env),
      tradedSection(setup, env),
      lineSection('volume', 'VolumeContext', setup, env),
      lineSection('futures', 'InstrumentContext', setup, env),
      { key: 'chart', title: titleFor('chart'), missing: `${TEXT.unavailable}${SEP}${COPY.chartReason}` },
      historySection(setup, env, history),
      { key: 'qualification', title: titleFor('qualification'),
        lines: [setup.provenance === 'synthetic' ? COPY.demoWords.qualification : COPY.realWords.qualification, COPY.ruleVersion(setup.ruleVersion)] },
    ],
  });
}
