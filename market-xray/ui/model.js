// View model for the slice 2 screen. It turns SetupCandidate records into frozen plain
// objects of display strings. Every evidence string comes from a slice 1 display
// function (labels, evidence segments, statuses, levels, availability wording); this
// module only joins them and adds interface words from copy.js. No DOM, no clock.
import {
  ContractError, isRegistered, evidenceLabel, evidenceParts, statusParts, evidenceState, formatLevel,
  availabilityText, primaryLevel, comparePrice, chainId, resolveAsOf, unavailable, parseInstant, istDate,
  formatDate, formatTimeRelative, tickSizeOn, sourceConnectionFor,
} from '../src/index.js';
import { SEP, STATUS, TEXT, MISSING_LABELS, formatRupees, formatQuantityText, formatCount, demoWith } from '../src/text.js';
import { isUnsafeChar } from '../src/errors.js';
import { COPY } from './copy.js';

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

const joinSegments = (segments) => segments.map((s) => s.text).join(SEP);
const segmentText = (parts, role) => parts.segments.find((s) => s.role === role)?.text ?? null;

/** Records and Unavailable values of one kind in a setup's evidence, in evidence order. */
function evidenceOf(setup, kind) {
  return setup.evidence.filter((e) => e.kind === kind || (e.kind === 'Unavailable' && e.missingKind === kind));
}

/**
 * Typed absence for a kind the setup carries no evidence about. Never a source answer:
 * "source not connected" when no source for the kind is connected, else "not loaded".
 */
function notLoaded(setup, kind, env) {
  const reason = sourceConnectionFor(kind, env.registry) === 'not_connected' ? 'not_connected' : 'not_loaded';
  return unavailable(kind, reason, { provenance: setup.provenance });
}

/**
 * Every known version of a reported event, from the setup's evidence and related lists,
 * once each by id (a revived setup holds separate copies of the same record).
 */
function versionsFor(setup, report) {
  const out = [];
  for (const r of [...setup.evidence, ...setup.related]) {
    if (r.kind === 'InstitutionalActivity' && chainId(r) === chainId(report) && !out.some((o) => o.id === r.id)) out.push(r);
  }
  return out;
}

function stateCtx(env, setup, record, selector) {
  const ctx = { asOf: env.asOf, policy: env.policy };
  if (record.kind === 'InstitutionalActivity') ctx.related = versionsFor(setup, record);
  if (selector !== undefined) ctx.selector = selector;
  return ctx;
}

/** Display status; a synthetic setup never shows a status without "Demo data". */
function statusFor(env, setup, record, selector) {
  const parts = statusParts(record, stateCtx(env, setup, record, selector));
  if (setup.provenance === 'synthetic' && !parts.demo) return demoWith(parts.stateText);
  return parts.status;
}

/** State wording when the state is not current, otherwise an empty string. */
function nonCurrentStateText(env, setup, record, selector) {
  const ctx = stateCtx(env, setup, record, selector);
  if (evidenceState(record, ctx).state === 'current') return '';
  return statusParts(record, ctx).stateText;
}

/**
 * Wording for an Unavailable value: the required availability text where SPEC.md defines
 * one for its kind and reason (it replaces the label), otherwise label and line.
 */
function missingText(value, env) {
  try {
    return availabilityText(value, env.registry);
  } catch (error) {
    if (!(error instanceof ContractError) || error.code !== 'bad_enum') throw error;
    return `${evidenceLabel(value)}${SEP}${joinSegments(evidenceParts(value, {}).segments)}`;
  }
}

// ---------------------------------------------------------------- blocks shared by row and detail

function primaryRecord(setup) {
  return setup.evidence.find((e) => e.id === setup.primary.recordId && e.kind !== 'Unavailable');
}

/**
 * The one record of a kind that the row and every detail section show: the primary
 * record when it is of that kind, else the first record, else the first Unavailable value.
 */
function pick(setup, kind) {
  const primary = primaryRecord(setup);
  if (primary.kind === kind) return primary;
  const values = evidenceOf(setup, kind);
  return values.find((v) => v.kind === kind) ?? values[0];
}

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

function nowBlock(setup, env) {
  const quote = pick(setup, 'Quote') ?? notLoaded(setup, 'Quote', env);
  if (quote.kind === 'Unavailable') {
    return { label: MISSING_LABELS.Quote, price: null, time: null, state: joinSegments(evidenceParts(quote, {}).segments) };
  }
  const parts = evidenceParts(quote, { asOf: env.asOf });
  if (segmentText(parts, 'price') === null) {
    return { label: parts.label, price: null, time: null, state: joinSegments(parts.segments) };
  }
  return { label: parts.label, price: segmentText(parts, 'price'), time: segmentText(parts, 'time'), state: nonCurrentStateText(env, setup, quote) };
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

/** The latest version at asOf of each reported event in the setup's evidence. */
function latestReports(setup, env) {
  const seen = new Set();
  const out = [];
  for (const report of evidenceOf(setup, 'InstitutionalActivity')) {
    if (report.kind !== 'InstitutionalActivity' || seen.has(chainId(report))) continue;
    seen.add(chainId(report));
    const latest = resolveAsOf(versionsFor(setup, report), chainId(report), env.asOf);
    if (latest !== null) out.push(latest);
  }
  return out;
}

const kindForSection = Object.freeze({
  orders: 'LiquiditySnapshot', zones: 'ChartZone', reported: 'InstitutionalActivity', traded: 'VolumeProfile',
  volume: 'VolumeContext', futures: 'InstrumentContext',
});

/** Evidence sections are titled with the slice 1 label for their kind; the rest use interface copy. */
const titleFor = (key) => (key in kindForSection ? MISSING_LABELS[kindForSection[key]] : COPY.sections[key]);

function missingSection(key, setup, env, values) {
  const value = values.find((v) => v.kind === 'Unavailable') ?? notLoaded(setup, kindForSection[key], env);
  // An absence in a synthetic setup is marked as demo data too, so "no match" never reads as a market fact.
  return { key, title: titleFor(key), missing: missingText(value, env), status: setup.provenance === 'synthetic' ? STATUS.demo : null };
}

function ordersSection(setup, env) {
  const values = evidenceOf(setup, 'LiquiditySnapshot');
  const snapshot = pick(setup, 'LiquiditySnapshot');
  if (snapshot === undefined || snapshot.kind !== 'LiquiditySnapshot') return missingSection('orders', setup, env, values);
  // Show an order-count column only when the source gave counts; a level without one says so.
  const counts = [...snapshot.bids, ...snapshot.asks].some((level) => level.orderCount !== undefined);
  const primarySelector = snapshot === primaryRecord(setup) ? setup.primary.selector : undefined;
  const isPrimary = (side, index) => primarySelector !== undefined && primarySelector.side === side && primarySelector.index === index;
  const sides = ['ask', 'bid'].map((side) => {
    const levels = side === 'bid' ? snapshot.bids : snapshot.asks;
    const sideParts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side, ...(levels.length > 0 ? { index: 0 } : {}) } });
    const rows = levels.map((level, index) => {
      const parts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side, index } });
      return {
        price: formatLevel(primaryLevel(snapshot, { selector: { side, index } })),
        quantity: segmentText(parts, 'quantity'),
        orders: !counts ? null : level.orderCount === undefined ? COPY.orderCountMissing : COPY.orderCount(formatCount(level.orderCount)),
        primary: isPrimary(side, index),
        marker: isPrimary(side, index) ? COPY.primaryMarker : '',
      };
    });
    // Sell orders read from the highest price down, so the two sides meet at the spread.
    if (side === 'ask') rows.reverse();
    // Staleness belongs to the whole snapshot (the section status); truncation belongs to one side.
    const sideCtx = stateCtx(env, setup, snapshot, { side });
    const partial = evidenceState(snapshot, sideCtx).state === 'partial';
    return {
      side,
      title: sideParts.label,
      line: levels.length === 0 ? joinSegments(sideParts.segments) : '',
      state: partial ? statusParts(snapshot, sideCtx).stateText : '',
      rows,
    };
  });
  const anyParts = evidenceParts(snapshot, { asOf: env.asOf, selector: { side: 'bid', ...(snapshot.bids.length > 0 ? { index: 0 } : {}) } });
  return {
    key: 'orders', title: titleFor('orders'), status: statusFor(env, setup, snapshot),
    line: [anyParts.tag, segmentText(anyParts, 'time')].filter(Boolean).join(SEP), orderCounts: counts, sides,
  };
}

function zonesSection(setup, env) {
  const values = evidenceOf(setup, 'ChartZone');
  const zones = values.filter((v) => v.kind === 'ChartZone');
  if (zones.length === 0) return missingSection('zones', setup, env, values);
  return {
    key: 'zones', title: titleFor('zones'),
    items: zones.map((zone) => {
      const parts = evidenceParts(zone, { asOf: env.asOf });
      const primary = zone === primaryRecord(setup);
      return { label: parts.label, price: formatLevel(primaryLevel(zone)), line: joinSegments(parts.segments), status: statusFor(env, setup, zone), primary, marker: primary ? COPY.primaryMarker : '' };
    }),
  };
}

function reportedSection(setup, env) {
  const values = evidenceOf(setup, 'InstitutionalActivity');
  const latest = latestReports(setup, env);
  if (latest.length === 0) return missingSection('reported', setup, env, values);
  return {
    key: 'reported', title: titleFor('reported'),
    items: latest.map((report) => {
      const parts = evidenceParts(report, { asOf: env.asOf });
      const withdrawn = report.status === 'withdrawn';
      const earlier = versionsFor(setup, report)
        .filter((v) => v.sourceVersion < report.sourceVersion && parseInstant(v.availableAt) <= env.asOfMs)
        .sort((a, b) => b.sourceVersion - a.sourceVersion)
        .map((v) => ({
          text: [COPY.version(v.sourceVersion), COPY.quantity(formatQuantityText(v.quantity.value, v.quantity.unit))].join(SEP),
          status: statusFor(env, setup, v),
        }));
      return {
        label: parts.label,
        price: !withdrawn && report.price !== undefined ? formatLevel(primaryLevel(report)) : null,
        quantity: withdrawn ? null : COPY.quantity(formatQuantityText(report.quantity.value, report.quantity.unit)),
        line: joinSegments(parts.segments),
        status: statusFor(env, setup, report),
        version: COPY.version(report.sourceVersion),
        link: report.provenance === 'observed'
          ? { href: report.sourceLink, text: COPY.sourceLink, open: true }
          : { href: null, text: COPY.sourceLinkSynthetic(report.sourceLink), open: false },
        earlier,
        primary: report === primaryRecord(setup),
        marker: report === primaryRecord(setup) ? COPY.primaryMarker : '',
      };
    }),
  };
}

function tradedSection(setup, env) {
  const values = evidenceOf(setup, 'VolumeProfile');
  const profiles = values.filter((v) => v.kind === 'VolumeProfile');
  if (profiles.length === 0) return missingSection('traded', setup, env, values);
  return {
    key: 'traded', title: titleFor('traded'),
    items: profiles.map((profile) => {
      const parts = evidenceParts(profile, { asOf: env.asOf });
      const scale = tickSizeOn(profile.instrument, istDate(parseInstant(profile.window.end))).scale;
      const unit = profile.coveredQuantity.unit;
      const most = profile.bins.reduce((max, b) => Math.max(max, b.quantity), 0);
      const bins = profile.bins.map((bin) => ({
        range: `${formatRupees(bin.low, scale)}–${formatRupees(bin.high, scale)}`,
        quantity: formatQuantityText(bin.quantity, unit),
        // Bar length in tenths of a percent of the largest bin: integer quantities only, never prices.
        share: most === 0 ? 0 : Math.round((bin.quantity * 1000) / most) / 10,
      })).reverse();
      return {
        label: parts.label,
        line: joinSegments(parts.segments),
        status: statusFor(env, setup, profile),
        covered: COPY.covered(formatCount(profile.coveredQuantity.value), formatQuantityText(profile.totalQuantity.value, unit)),
        allocation: profile.method === 'estimated' ? COPY.allocation(profile.allocationRule) : null,
        corrections: COPY.corrections(profile.correctionsNote),
        bins,
      };
    }),
  };
}

function lineSection(key, kind, setup, env) {
  const values = evidenceOf(setup, kind);
  const record = pick(setup, kind);
  if (record === undefined || record.kind !== kind) return missingSection(key, setup, env, values);
  const parts = evidenceParts(record, { asOf: env.asOf });
  return { key, title: titleFor(key), items: [{ label: parts.label, line: joinSegments(parts.segments), status: statusFor(env, setup, record) }] };
}

/**
 * The detail for one setup: the same primary level as its row, every level on the
 * stock, and one section per evidence kind, each saying plainly when it is missing.
 * @param {object} setup
 * @param {{ asOf: string, policy: object, registry: object }} input
 */
export function buildDetail(setup, input) {
  const env = readInput('buildDetail', input, ['asOf', 'policy', 'registry'], []);
  assertSetup('buildDetail', setup, env);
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
      { key: 'history', title: titleFor('history'), missing: `${TEXT.unavailable}${SEP}${COPY.historyReason}` },
      { key: 'qualification', title: titleFor('qualification'),
        lines: [setup.provenance === 'synthetic' ? COPY.demoWords.qualification : COPY.realWords.qualification, COPY.ruleVersion(setup.ruleVersion)] },
    ],
  });
}
