// Keeps SPEC.md, DATA_CONTRACT.md and STATUS.md in step with the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { RECORD_KINDS, CONTRACT_VERSION } from '../src/evidence.js';
import { RECORD_FIELDS, AVAILABILITY_KINDS, REASON_CODES } from '../src/codes.js';
import { ERROR_CODES } from '../src/errors.js';
import { SOURCE_REGISTRY, SOURCE_IDS } from '../src/sources.js';
import { LABELS, MISSING_LABELS } from '../src/text.js';
import * as api from '../src/index.js';
import { readDoc, tableUnder, ticks, exactTick } from './_support/markdown.js';

const CONTRACT = readDoc('DATA_CONTRACT.md');
const SPEC = readDoc('SPEC.md');
const STATUS = readDoc('STATUS.md');
const records = tableUnder(CONTRACT, 'Record types', 'DATA_CONTRACT.md').rows;
const sources = tableUnder(CONTRACT, 'Sources', 'DATA_CONTRACT.md').rows;
const claims = tableUnder(CONTRACT, 'Product claims', 'DATA_CONTRACT.md').rows;
const kindOf = (row) => exactTick(row['Record type']);

const HANDOFF_TYPES = ['ChartZone', 'LiquiditySnapshot', 'InstitutionalActivity', 'VolumeContext', 'TradeObservation', 'VolumeProfile',
  'InstrumentContext', 'PriceVolumeEvent', 'ComparisonDefinition', 'HistoricalMatchSet', 'EventOutcome', 'SetupCandidate',
  'SectorSnapshot', 'SectorTransition', 'ScanSnapshot'];

test('DRIFT-1 the record-types table has the eighteen types, written as `Kind`', () => {
  for (const row of records) assert.ok(kindOf(row), `first cell must be one backticked kind: ${row['Record type']}`);
  const kinds = records.map(kindOf);
  assert.equal(new Set(kinds).size, kinds.length, 'duplicate record row');
  assert.deepEqual([...kinds].sort(), [...HANDOFF_TYPES, 'Instrument', 'Quote', 'DailyBarSeries'].sort());
});

test('DRIFT-2 rows marked slice 1 or 3 and RECORD_KINDS match in both directions', () => {
  const implemented = records.filter((r) => ['1', '3'].includes(r['Implemented in slice'])).map(kindOf);
  for (const kind of RECORD_KINDS) assert.ok(implemented.includes(kind), `DATA_CONTRACT.md is missing a slice-1 or slice-3 row for ${kind}`);
  for (const kind of implemented) assert.ok(RECORD_KINDS.includes(kind), `DATA_CONTRACT.md marks ${kind} implemented, but RECORD_KINDS lacks it`);
});

test('DRIFT-3 implemented rows list exactly the fields the constructor declares', () => {
  for (const row of records.filter((r) => ['1', '3'].includes(r['Implemented in slice']))) {
    const kind = kindOf(row);
    assert.deepEqual(ticks(row['Required fields']).sort(), [...RECORD_FIELDS[kind].required].sort(), `${kind} required fields`);
    const optional = row['Optional fields'] === '—' ? [] : ticks(row['Optional fields']);
    assert.deepEqual(optional.sort(), [...RECORD_FIELDS[kind].optional].sort(), `${kind} optional fields`);
  }
});

test('DRIFT-4 every record row names known sources', () => {
  for (const row of records) {
    const ids = ticks(row.Sources);
    assert.ok(ids.length > 0, `${kindOf(row)} names no source`);
    for (const id of ids) assert.ok(SOURCE_IDS.includes(id), `${kindOf(row)} names unknown source ${id}`);
  }
});

test('DRIFT-5 the sources table matches sources.js: ids, statuses and providers', () => {
  const docIds = sources.map((r) => exactTick(r['Source id']));
  assert.deepEqual(docIds, [...SOURCE_IDS], 'source rows must match SOURCE_IDS in order');
  for (const s of SOURCE_REGISTRY.sources) {
    const row = sources.find((r) => exactTick(r['Source id']) === s.id);
    assert.equal(exactTick(row['Connection status']), s.connection, `${s.id} connection status`);
    const providers = s.candidates.length ? s.candidates.map((c) => `${c.name} (${c.verification})`).join('; ') : '—';
    assert.equal(row['Candidate providers'], providers, `${s.id} providers`);
  }
});

test('DRIFT-6 the claims table has the twelve claims and names known records and sources', () => {
  assert.deepEqual(claims.map((c) => c.Claim), ['Now price', 'Primary level', 'Visible orders', 'Reported institutional activity', 'Chart zone',
    'Traded volume at price', 'Unusual volume', 'Futures context', 'Sector context', 'Past comparisons', 'Coverage line', 'Paper call results']);
  const kinds = records.map(kindOf);
  for (const c of claims) {
    for (const k of ticks(c.Records)) assert.ok(kinds.includes(k), `${c.Claim} names unknown record ${k}`);
    for (const id of ticks(c.Sources)) assert.ok(SOURCE_IDS.includes(id), `${c.Claim} names unknown source ${id}`);
    assert.ok(c['What it cannot establish'].length > 0, `${c.Claim} must say what it cannot establish`);
  }
});

test('DRIFT-7 every error code has exactly one SPEC.md anchor, and src throws no undocumented code', () => {
  const anchors = [...SPEC.matchAll(/id="err-([a-z_]+)"/g)].map((m) => m[1]);
  for (const code of Object.keys(ERROR_CODES)) assert.equal(anchors.filter((a) => a === code).length, 1, `SPEC.md anchor for ${code}`);
  for (const a of anchors) assert.ok(a in ERROR_CODES, `SPEC.md documents unknown code ${a}`);
  for (const row of tableUnder(SPEC, '6. Error codes', 'SPEC.md').rows) {
    const code = /id="err-([a-z_]+)"/.exec(row.Code)[1];
    assert.equal(row.Meaning, ERROR_CODES[code], `SPEC.md meaning for ${code} differs from ERROR_CODES`);
  }
  const srcDir = new URL('../src/', import.meta.url);
  for (const file of readdirSync(srcDir).filter((f) => f.endsWith('.js'))) {
    const text = readFileSync(new URL(file, srcDir), 'utf8');
    for (const m of text.matchAll(/(reason: \{ )?code: '([a-z_]+)'/g)) {
      if (m[1]) assert.ok(REASON_CODES.includes(m[2]), `${file} uses unknown reason code ${m[2]}`);
      else assert.ok(m[2] in ERROR_CODES || REASON_CODES.includes(m[2]), `${file} uses undocumented code ${m[2]}`);
    }
  }
});

test('DRIFT-8 the glossary uses only real kinds, sources, availability kinds and labels', () => {
  const { rows } = tableUnder(SPEC, '7. Glossary', 'SPEC.md');
  const labels = new Set([...Object.values(LABELS), ...Object.values(MISSING_LABELS)]);
  const kinds = new Set([...RECORD_KINDS, 'Unavailable']);
  for (const row of rows) {
    for (const k of ticks(row['Record kind'])) assert.ok(kinds.has(k), `glossary ${row.Concept}: unknown kind ${k}`);
    for (const id of ticks(row['Source id'])) assert.ok(SOURCE_IDS.includes(id), `glossary ${row.Concept}: unknown source ${id}`);
    for (const a of ticks(row['Availability kind'])) assert.ok(AVAILABILITY_KINDS.includes(a), `glossary ${row.Concept}: unknown availability kind ${a}`);
    if (row.Label !== '—') for (const l of row.Label.split(' / ')) assert.ok(labels.has(l), `glossary ${row.Concept}: unknown label ${l}`);
  }
  for (const kind of RECORD_KINDS) assert.ok(rows.some((r) => ticks(r['Record kind']).includes(kind)), `glossary lacks ${kind}`);
});

test('DRIFT-9 the Public API table and src/index.js list the same names', () => {
  const { rows } = tableUnder(SPEC, '2. Public API', 'SPEC.md');
  const documented = rows.map((r) => exactTick(r.Function));
  for (const name of Object.keys(api)) assert.ok(documented.includes(name), `SPEC.md Public API lacks ${name}`);
  for (const name of documented) assert.ok(name in api, `SPEC.md documents ${name}, which src/index.js does not export`);
});

test('DRIFT-10 every rule id has tests and every test prefix is a documented rule', () => {
  const { rows } = tableUnder(SPEC, '1. Rules', 'SPEC.md');
  const ruleIds = rows.map((r) => r.Id);
  const testDir = new URL('./', import.meta.url);
  const used = new Set();
  for (const file of readdirSync(testDir).filter((f) => f.endsWith('.test.js'))) {
    const text = readFileSync(new URL(file, testDir), 'utf8');
    for (const m of text.matchAll(/test\(['`]([A-Z]+)-\d+ /g)) used.add(m[1]);
  }
  for (const id of ruleIds) assert.ok(used.has(id), `rule ${id} has no test`);
  for (const id of used) assert.ok(ruleIds.includes(id), `test prefix ${id} is not a rule in SPEC.md`);
});

test('DRIFT-11 the contract version appears in DATA_CONTRACT.md, SPEC.md and STATUS.md', () => {
  for (const [name, doc] of [['DATA_CONTRACT.md', CONTRACT], ['SPEC.md', SPEC], ['STATUS.md', STATUS]]) {
    assert.ok(doc.includes(`Contract version \`${CONTRACT_VERSION}\``), `${name} must state Contract version \`${CONTRACT_VERSION}\``);
  }
});
