// Slice 3 history wired into the shared modules (integration): record kinds and
// revival, match-set states, the display allow-list, the Past comparisons line and
// status, the demo detail with its history panel, and drift between the history
// tables and the shared ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECORD_KINDS, RECORD_FIELDS, REASON_CODES, ERROR_CODES, PROPOSED_POLICY, evidenceState, evidenceParts, evidenceLabel, evidenceLine,
  stateText, displayStatus, statusParts, reviveRecord, recordToInput, isRegistered, unavailable, makeQuote, makeChartZone, makeSetupCandidate,
  compareHistory, comparisonView, matchSetState, matchFeatures, buildPriceVolumeEvents, summarizeOutcomes, buildSessionCalendar, parseInstant,
  makeSourceRegistry,
} from '../src/index.js';
import { HISTORY_ERROR_CODES, HISTORY_REASON_CODES, HISTORY_RECORD_FIELDS } from '../src/history-codes.js';
import { HISTORY_REASON_TEXT } from '../src/history-reasons.js';
import { REASON_TEXT, MISSING_LABELS, LABELS } from '../src/text.js';
import { candidates, FIXTURE_AS_OF, FIXTURE_POLICY, FIXTURE_REGISTRY } from '../src/fixtures.js';
import {
  FIXTURE_HISTORY, FIXTURE_HISTORY_SERIES, FIXTURE_HISTORY_CALENDAR, FIXTURE_COMPARISON,
} from '../src/history-fixtures.js';
import { buildDetail } from '../ui/model.js';
import { renderDetail } from '../ui/render.js';
import { historyBody } from '../ui/history-render.js';
import { FakeDocument } from './_support/fake-dom.js';
import { scan } from './_support/scan.js';
import { readDoc, tableUnder } from './_support/markdown.js';
import { AS_OF, POLICY as BASE_POLICY, stock, zoneInput, quoteInput } from './_support/builders.js';
import { TEST_DEF, plantedTable, seriesFrom, finalAfter } from './_support/history-builders.js';
import { expectCode } from './_support/date-guard.js';

const HISTORY_KINDS = ['DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'HistoricalMatchSet', 'EventOutcome'];
const HINDALCO = FIXTURE_HISTORY.HINDALCO;
const HDFCBANK = FIXTURE_HISTORY.HDFCBANK;
const at = (asOf, policy = FIXTURE_POLICY) => ({ asOf, policy });
const policyWith = (latestSessionDate, latestFinalBarDate) => ({ ...PROPOSED_POLICY, latestSessionDate, latestFinalBarDate });

/** An observed same-stock comparison for HINDALCO whose last bar is `end` (available at end + 1, 08:00 IST). */
function observedComparison(end) {
  const rows = plantedTable(3, 560, [[0, 110, 280], [3, 100, 300], [60, 100, 300], [120, 100, 300], [180, 100, 300]], { end });
  const series = seriesFrom({ rows });
  const asOf = finalAfter(end);
  const calendar = buildSessionCalendar([series], { asOf, definition: TEST_DEF });
  return compareHistory({ series, calendar, definition: TEST_DEF, asOf, policy: { latestSessionDate: end, latestFinalBarDate: end } });
}

/** The detail as ui/main.js builds it: with the stock's demo history when one exists. */
const detailWithHistory = (setup) => buildDetail(setup, {
  asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY,
  ...(FIXTURE_HISTORY[setup.instrument.symbol] ? { history: FIXTURE_HISTORY[setup.instrument.symbol] } : {}),
});
const historyOf = (detail) => detail.sections.find((s) => s.key === 'history');

/** An observed setup on HINDALCO at the slice 1 test time. */
function observedSetup() {
  const zone = makeChartZone(zoneInput({ id: 'zone-observed' }));
  return makeSetupCandidate({ id: 'setup-observed', instrument: stock(), direction: 'buying', evidence: [zone, makeQuote(quoteInput())],
    primary: { recordId: zone.id }, related: [], reasonCodes: ['fixture_placeholder'], asOf: AS_OF, ruleVersion: 'test-0', sourceId: 'test' });
}

/** Every string in a value, flattened. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (typeof value === 'object' && value !== null) for (const v of Object.values(value)) strings(v, out);
  return out;
}

test('REC-32 RECORD_KINDS has fourteen kinds; reviveRecord rebuilds every history kind; RECORD_FIELDS carries the history field lists', () => {
  assert.equal(RECORD_KINDS.length, 14);
  for (const kind of HISTORY_KINDS) {
    assert.ok(RECORD_KINDS.includes(kind), kind);
    assert.deepEqual(RECORD_FIELDS[kind], HISTORY_RECORD_FIELDS[kind], kind);
  }
  const samples = {
    DailyBarSeries: FIXTURE_HISTORY_SERIES.HINDALCO,
    PriceVolumeEvent: HINDALCO.reference,
    ComparisonDefinition: FIXTURE_COMPARISON,
    HistoricalMatchSet: HINDALCO.matched,
    EventOutcome: HINDALCO.outcomes[0],
  };
  for (const [kind, record] of Object.entries(samples)) {
    assert.equal(record.kind, kind);
    for (const input of [JSON.stringify(record), JSON.parse(JSON.stringify(record)), record, recordToInput(record)]) {
      const revived = reviveRecord(input);
      assert.ok(isRegistered(revived), kind);
      assert.notEqual(revived, record, `${kind}: a new record`);
      assert.equal(JSON.stringify(revived), JSON.stringify(record), `${kind} round-trips`);
    }
  }
  // Revival runs the constructor, so an edited record is refused.
  const edited = JSON.parse(JSON.stringify(HINDALCO.matched));
  edited.counts.matured += 1;
  expectCode(assert, () => reviveRecord(edited), 'episode_invalid');
  // A ComparisonResult is not a record kind: it has its own reviver.
  expectCode(assert, () => reviveRecord(JSON.stringify(HINDALCO)), 'bad_enum');
  // Only HistoricalMatchSet, of the history kinds, can be missing.
  assert.equal(unavailable('HistoricalMatchSet', 'not_loaded', { provenance: 'synthetic' }).missingKind, 'HistoricalMatchSet');
  for (const kind of ['DailyBarSeries', 'PriceVolumeEvent', 'ComparisonDefinition', 'EventOutcome']) expectCode(assert, () => unavailable(kind, 'not_loaded'), 'bad_enum');
});

test('STATE-24 a match set is unavailable before its time, stale after a later final bar, partial with gaps, else a daily comparison', () => {
  const ms = HINDALCO.matched;
  const check = (subject, ctx, expected) => {
    const result = evidenceState(subject, ctx);
    assert.deepEqual({ state: result.state, reason: result.reason }, expected);
    assert.equal(result.demo, true);
    const direct = matchSetState(subject, { asOfMs: parseInstant(ctx.asOf), policy: ctx.policy });
    assert.deepEqual({ state: direct.state, reason: direct.reason }, expected, 'evidenceState and matchSetState agree');
  };
  check(ms, at('2026-10-09T07:59:59+05:30'), { state: 'unavailable', reason: { code: 'not_yet_available' } });
  check(ms, at(FIXTURE_AS_OF), { state: 'historical', reason: { code: 'daily_comparison' } });
  check(ms, at('2026-10-10T09:00:00+05:30', policyWith('2026-10-09', '2026-10-09')), { state: 'stale', reason: { code: 'stale' } });
  check(ms, at('2026-10-10T09:00:00+05:30', policyWith('2026-10-09', '2026-10-08')), { state: 'historical', reason: { code: 'daily_comparison' } });
  check(HDFCBANK.matched, at(FIXTURE_AS_OF), { state: 'partial', reason: { code: 'below_expected' } });
  check(HDFCBANK.matched, at('2026-10-10T09:00:00+05:30', policyWith('2026-10-09', '2026-10-09')), { state: 'stale', reason: { code: 'stale' } });
  // latestFinalBarDate is required for a match set, and is checked against the session date and asOf.
  expectCode(assert, () => evidenceState(ms, at(FIXTURE_AS_OF, { ...PROPOSED_POLICY, latestSessionDate: '2026-10-08' })), 'ctx_required');
  expectCode(assert, () => evidenceState(ms, at(FIXTURE_AS_OF, policyWith('2026-10-07', '2026-10-08'))), 'time_order');
  expectCode(assert, () => evidenceState(ms, at(FIXTURE_AS_OF, { ...PROPOSED_POLICY, latestFinalBarDate: '2026-10-10' })), 'time_order');
  // Other kinds do not need the key.
  assert.equal(evidenceState(makeQuote(quoteInput()), { asOf: AS_OF, policy: BASE_POLICY }).state, 'current');
});

test('STATE-25 only display kinds have a state or a line: the history records and views throw not_display_kind', () => {
  const events = buildPriceVolumeEvents({ series: FIXTURE_HISTORY_SERIES.HINDALCO, calendar: FIXTURE_HISTORY_CALENDAR, definition: FIXTURE_COMPARISON, asOf: FIXTURE_AS_OF });
  const subjects = {
    ComparisonResult: HINDALCO,
    MatchFeatures: matchFeatures(events.slice(-2))[0],
    SessionCalendar: FIXTURE_HISTORY_CALENDAR,
    OutcomeSummary: summarizeOutcomes({ outcomes: HINDALCO.outcomes, episodeIds: HINDALCO.outcomes.map((o) => o.episodeId), definition: FIXTURE_COMPARISON }),
    DailyBarSeries: FIXTURE_HISTORY_SERIES.HINDALCO,
    PriceVolumeEvent: HINDALCO.reference,
    ComparisonDefinition: FIXTURE_COMPARISON,
    EventOutcome: HINDALCO.outcomes[0],
  };
  for (const [kind, subject] of Object.entries(subjects)) {
    assert.ok(isRegistered(subject), `${kind} is a registered value`);
    assert.equal(subject.kind, kind);
    for (const [name, fn] of [
      ['evidenceState', () => evidenceState(subject, at(FIXTURE_AS_OF))],
      ['evidenceParts', () => evidenceParts(subject, { asOf: FIXTURE_AS_OF })],
      ['evidenceLabel', () => evidenceLabel(subject)],
      ['stateText', () => stateText({ state: 'historical', reason: { code: 'daily_comparison' }, demo: true }, subject, { asOf: FIXTURE_AS_OF })],
      ['displayStatus', () => displayStatus(subject, at(FIXTURE_AS_OF))],
    ]) {
      assert.throws(fn, (e) => e.code === 'not_display_kind', `${name}(${kind})`);
    }
  }
});

test('DISP-28 a match set reads Past comparisons, with its basis and counts, and its state in history wording', () => {
  const ms = HINDALCO.matched;
  assert.equal(LABELS.pastComparisons, 'Past comparisons');
  assert.equal(MISSING_LABELS.HistoricalMatchSet, 'Past comparisons');
  assert.equal(evidenceLabel(ms), 'Past comparisons');
  assert.equal(evidenceLine(ms, { asOf: FIXTURE_AS_OF }), 'Daily comparison · based on 08 Oct 2026 · 13 comparable episodes · 12 with all outcomes · 1 pending');
  assert.deepEqual(evidenceParts(ms, { asOf: FIXTURE_AS_OF }).segments.map((s) => s.role), ['basis', 'count']);
  assert.equal(evidenceLine(ms, { asOf: '2026-10-09T07:00:00+05:30' }), 'Unavailable · not yet available at this time');
  assert.equal(displayStatus(ms, at(FIXTURE_AS_OF)), 'Demo data · Daily comparison · based on 08 Oct 2026');
  const later = at('2026-10-10T09:00:00+05:30', policyWith('2026-10-09', '2026-10-09'));
  assert.equal(displayStatus(ms, later), 'Demo data · Stale · based on 08 Oct 2026');
  assert.equal(statusParts(ms, later).stateText, 'Stale · based on 08 Oct 2026');
  assert.equal(displayStatus(HDFCBANK.matched, at(FIXTURE_AS_OF)), 'Demo data · Partial coverage · 222/522 sessions');
  assert.equal(statusParts(HDFCBANK.matched, at(FIXTURE_AS_OF)).stateText, 'Partial coverage · 222/522 sessions');
  // The panel's status and the match set's display status are the same words.
  for (const symbol of ['HINDALCO', 'TATASTEEL', 'HDFCBANK', 'ITC']) {
    const result = FIXTURE_HISTORY[symbol];
    assert.equal(comparisonView(result, at(FIXTURE_AS_OF)).status, displayStatus(result.matched, at(FIXTURE_AS_OF)), symbol);
  }
  // Observed history has no Demo data prefix and never reads Live.
  const observed = observedComparison('2026-10-08');
  assert.equal(observed.provenance, 'observed');
  const policy = policyWith('2026-10-08', '2026-10-08');
  assert.equal(displayStatus(observed.matched, at('2026-10-09T09:00:00+05:30', policy)), 'Daily comparison · based on 08 Oct 2026');
  assert.equal(displayStatus(observed.matched, at('2026-10-10T09:00:00+05:30', policyWith('2026-10-09', '2026-10-09'))), 'Stale · based on 08 Oct 2026');
  assert.equal(comparisonView(observed, at('2026-10-09T09:00:00+05:30', policy)).status, 'Daily comparison · based on 08 Oct 2026');
  // A missing match set reads its reason under the same label.
  const missing = unavailable('HistoricalMatchSet', 'not_loaded', { provenance: 'synthetic' });
  assert.equal(`${evidenceLabel(missing)} · ${evidenceLine(missing, {})}`, 'Past comparisons · Unavailable · not loaded for this stock');
  assert.equal(displayStatus(missing, at(FIXTURE_AS_OF)), 'Demo data · Unavailable · not loaded for this stock');
});

test('UI-53 the demo detail shows Past comparisons for each stock as main.js builds it', () => {
  const section = (key) => historyOf(detailWithHistory(candidates[key]));
  const hindalco = section('HINDALCO_BUYING');
  assert.equal(hindalco.title, 'Past comparisons');
  assert.equal(hindalco.status, 'Demo data · Daily comparison · based on 08 Oct 2026');
  assert.equal(hindalco.missing, undefined);
  assert.deepEqual(hindalco.history.tables.map((t) => [t.title, t.note]), [['Last 5', '5 most recent'], ['Last 10', '10 most recent']]);
  assert.match(hindalco.history.baseline.title, /^Same-stock baseline · \d+ episodes since /);
  assert.equal(hindalco.history.baseline.rows.length, 3);
  assert.equal(hindalco.history.found, '13 comparable episodes · 12 with all outcomes · 1 pending');

  const tatasteel = section('TATASTEEL_SELLING');
  assert.equal(tatasteel.status, 'Demo data · Daily comparison · based on 08 Oct 2026');
  assert.deepEqual(tatasteel.history.tables.map((t) => t.note), ['3 of 5 · fewer comparable episodes exist', '3 of 10 · fewer comparable episodes exist']);
  assert.equal(tatasteel.history.examples.length, 3, 'three dated examples, never padded');
  for (const table of tatasteel.history.tables) assert.equal(table.rows.length, 3);

  const hdfcbank = section('HDFCBANK_BUYING');
  assert.match(hdfcbank.status, /^Demo data · Partial coverage · \d+\/\d+ sessions$/);
  assert.match(hdfcbank.history.baseline.missing, /^Insufficient comparable history · \d+ episodes?, 20 needed$/);

  const itc = section('ITC_BUYING');
  assert.equal(itc.history.empty, 'No comparable episodes in the search window');
  assert.deepEqual(itc.history.tables, []);

  const jswsteel = section('JSWSTEEL_BUYING');
  assert.equal(jswsteel.missing, 'Unavailable · baseline missing');
  assert.equal(jswsteel.status, 'Demo data · Unavailable · baseline missing');
  assert.equal(jswsteel.history, undefined);

  const infy = section('INFY_SELLING');
  assert.equal(FIXTURE_HISTORY.INFY, undefined);
  assert.equal(infy.missing, 'Past comparisons · Unavailable · not loaded for this stock');
  assert.equal(infy.status, 'Demo data');

  for (const setup of Object.values(candidates)) {
    for (const s of strings(detailWithHistory(setup))) assert.doesNotMatch(s, /\bLive\b/, `${setup.id}: ${s}`);
  }
});

test('UI-54 buildDetail refuses history that is not a comparison for this stock, of this provenance, at this time', () => {
  const env = { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY, registry: FIXTURE_REGISTRY };
  const setup = candidates.HINDALCO_BUYING;
  const refused = (history, code, over = {}, s = setup, problem = '') => assert.throws(() => buildDetail(s, { ...env, ...over, history }),
    (e) => e.code === code && e.kind === 'buildDetail' && e.field === 'history' && e.message.includes(problem), `${code} ${problem}`);
  refused(JSON.parse(JSON.stringify(HINDALCO)), 'unvalidated_record');
  refused({ kind: 'ComparisonResult' }, 'unvalidated_record');
  refused(makeQuote(quoteInput({ instrument: setup.instrument, sourceId: 'fixture', provenance: 'synthetic' })), 'bad_enum', {}, setup, 'not a comparison result');
  refused(unavailable('Quote', 'not_loaded', { provenance: 'synthetic' }), 'bad_enum', {}, setup, 'not a comparison result');
  refused(FIXTURE_HISTORY.TATASTEEL, 'instrument_mismatch');
  // Observed history: before its time, on a synthetic setup, or under a fixture-mode registry.
  const late = observedComparison('2026-10-09');
  const early = observedComparison('2026-10-08');
  assert.equal(early.availableAt, '2026-10-09T08:00:00+05:30');
  const observed = observedSetup();
  assert.equal(observed.provenance, 'observed');
  const liveEnv = { asOf: AS_OF, policy: { ...BASE_POLICY, latestFinalBarDate: '2026-10-08' } };
  const liveRegistry = { registry: makeSourceRegistry({ mode: 'live', connections: { quotes: 'observed', 'daily-bars': 'observed' } }) };
  refused(late, 'time_order', { ...liveEnv, ...liveRegistry }, observed, 'history became available after the screen time');
  refused(early, 'bad_enum', {}, setup, 'history provenance differs from the setup');
  refused(unavailable('HistoricalMatchSet', 'not_loaded', { provenance: 'observed' }), 'bad_enum', {}, setup, 'history provenance differs from the setup');
  refused(early, 'bad_enum', liveEnv, observed, 'a fixture-mode registry was given observed history');
  // Accepted: the stock's own synthetic history, a synthetic Unavailable, observed history under a live registry.
  assert.equal(historyOf(buildDetail(setup, { ...env, history: HINDALCO })).status, 'Demo data · Daily comparison · based on 08 Oct 2026');
  assert.equal(historyOf(buildDetail(setup, { ...env, history: unavailable('HistoricalMatchSet', 'no_data_for_instrument', { registry: FIXTURE_REGISTRY }) })).missing,
    'Past comparisons · Unavailable · no data for this stock');
  const accepted = historyOf(buildDetail(observed, { ...liveEnv, ...liveRegistry, history: early }));
  assert.equal(accepted.status, 'Daily comparison · based on 08 Oct 2026');
  assert.ok(accepted.history.tables.length > 0);
  expectCode(assert, () => buildDetail(setup, { ...env, extra: 1 }), 'unknown_ctx_key');
});

test('UI-55 renderDetail renders the history body, and the dialog keeps its close button', () => {
  const doc = new FakeDocument();
  const container = doc.getElementById('detail-inner');
  renderDetail(doc, container, detailWithHistory(candidates.HINDALCO_BUYING));
  const sections = container.querySelectorAll('.detail-section');
  const history = sections.find((s) => s.dataset.section === 'history');
  assert.equal(history.querySelector('.detail-section-title').textContent, 'Past comparisons');
  const tables = history.querySelectorAll('.history-table');
  assert.equal(tables.length, 3);
  for (const table of tables) assert.equal(table.tagName, 'TABLE');
  const more = history.querySelector('.history-more');
  assert.equal(more.tagName, 'DETAILS');
  assert.equal(more.querySelector('summary').textContent, 'Dated examples and matching rules');
  assert.equal(history.querySelector('.history-status').textContent, 'Demo data · Daily comparison · based on 08 Oct 2026');
  // The body is exactly historyBody of the same view.
  const view = comparisonView(HINDALCO, at(FIXTURE_AS_OF));
  assert.equal(history.querySelector('.history').textContent, historyBody(new FakeDocument(), view).textContent);
  const close = [...container.descendants()].filter((n) => n.dataset.action === 'close-detail');
  assert.equal(close.length, 1);
  assert.equal(close[0].tagName, 'BUTTON');
  // An unavailable or missing panel renders as a missing line with its chip.
  renderDetail(doc, container, detailWithHistory(candidates.INFY_SELLING));
  const infy = container.querySelectorAll('.detail-section').find((s) => s.dataset.section === 'history');
  assert.equal(infy.querySelector('.missing').textContent, 'Past comparisons · Unavailable · not loaded for this stock Demo data');
  assert.equal(infy.querySelectorAll('.history-table').length, 0);
});

test('UI-56 ui/model.js takes the evidence sections from ./sections.js and defines none of them itself', () => {
  const src = readFileSync(new URL('../ui/model.js', import.meta.url), 'utf8');
  const moved = ['joinSegments', 'segmentText', 'evidenceOf', 'notLoaded', 'versionsFor', 'stateCtx', 'statusFor', 'nonCurrentStateText', 'missingText', 'primaryRecord',
    'pick', 'nowBlock', 'latestReports', 'kindForSection', 'titleFor', 'missingSection', 'ordersSection', 'zonesSection', 'reportedSection', 'tradedSection', 'lineSection'];
  const { tokens } = scan(src, 'ui/model.js');
  const defined = [];
  tokens.forEach((tok, k) => {
    if (tok.type !== 'ident' || !['function', 'const', 'let', 'var', 'class'].includes(tok.value)) return;
    const name = tokens[k + 1];
    if (name?.type === 'ident' && moved.includes(name.value)) defined.push(`${name.value} at ${name.where}`);
  });
  assert.deepEqual(defined, []);
  const imports = [...src.matchAll(/import \{([^}]+)\} from '\.\/sections\.js';/g)];
  assert.equal(imports.length, 1, 'one import from ./sections.js');
  const names = imports[0][1].split(',').map((n) => n.trim()).filter(Boolean);
  for (const name of ['nowBlock', 'ordersSection', 'zonesSection', 'reportedSection', 'tradedSection', 'lineSection', 'missingSection', 'titleFor']) {
    assert.ok(names.includes(name), `imports ${name}`);
  }
  assert.match(src, /import \{ comparisonView \} from '\.\.\/src\/comparison-display\.js';/);
  assert.doesNotMatch(src, /history-fixtures/, 'the view model never loads demo history');
});

test('FIX-12 FIXTURE_POLICY carries latestFinalBarDate 08 Oct 2026, at or before latestSessionDate', () => {
  assert.equal(FIXTURE_POLICY.latestFinalBarDate, '2026-10-08');
  assert.ok(FIXTURE_POLICY.latestFinalBarDate <= FIXTURE_POLICY.latestSessionDate);
  assert.ok(Object.isFrozen(FIXTURE_POLICY));
  // The demo history was computed under the same dates.
  for (const result of Object.values(FIXTURE_HISTORY)) assert.ok(result.referenceDate === null || result.referenceDate <= FIXTURE_POLICY.latestFinalBarDate);
  assert.equal(evidenceState(HINDALCO.matched, at(FIXTURE_AS_OF)).state, 'historical', 'the fixture policy judges the demo history without a stale read');
});

test('DRIFT-12 the history codes, reasons and wording are wired into the shared tables, and every test prefix is a SPEC rule', () => {
  for (const [code, meaning] of Object.entries(HISTORY_ERROR_CODES)) assert.equal(ERROR_CODES[code], meaning, code);
  for (const code of HISTORY_REASON_CODES) {
    assert.ok(REASON_CODES.includes(code), code);
    assert.equal(REASON_TEXT[code], HISTORY_REASON_TEXT[code], code);
  }
  assert.equal(new Set(REASON_CODES).size, REASON_CODES.length, 'no reason code twice');
  for (const code of ['failed_validation', 'market_closed']) assert.ok(REASON_CODES.includes(code) && typeof REASON_TEXT[code] === 'string', code);
  for (const code of ['snapshot_date', 'duplicate_key', 'crossed_book']) assert.ok(code in ERROR_CODES, code);
  for (const code of REASON_CODES) assert.equal(typeof REASON_TEXT[code], 'string', `REASON_TEXT has ${code}`);
  const rules = tableUnder(readDoc('SPEC.md'), '1. Rules', 'SPEC.md').rows.map((r) => r.Id);
  for (const id of ['MASTER', 'STORE', 'SECRET', 'FETCH', 'JOB', 'BARS', 'CAL', 'FEAT', 'EPIS', 'BOUND', 'OUT', 'HIST', 'SESS', 'TICK', 'LIVE', 'STREAM', 'SERVE']) {
    assert.ok(rules.includes(id), `SPEC.md §1 lists ${id}`);
  }
});
