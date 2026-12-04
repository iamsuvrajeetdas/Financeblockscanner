import './_support/no-network.js';
// Canonical JSON, the seal hash and npm run scan (jobs/scan.js) on a local store of the
// synthetic universe: dry runs, the freeze refusal, sealing and the chain, an already
// sealed day, coverage, the universe of D and ticks from the saved lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson } from '../src/canonical.js';
import { NSE_RULE_SET, RULE_SET } from '../src/rule-sets.js';
import { makeLocalStore } from '../adapters/storage/local-store.js';
import { universeRowFor, barsFingerprint } from '../adapters/kite/daily-bars.js';
import { writeListFiles } from '../adapters/kite/files.js';
import { GENESIS_HASH, main, parseScanArgs, ruleSetIdentity, sealHash } from '../jobs/scan.js';
import { MEMBERS, SESSIONS, memberRows, makeClock, syntheticUniverse } from './_support/fake-kite.js';
import { NSE_ROWS, NFO_ROWS, csvOf } from './_support/kite-lists.js';
import { testTempDir } from './_support/no-network.js';
import { nseUniverseRow } from './_support/nse-universe.js';

const RUN = '00000000-0000-4000-8000-000000000001';
const FROZEN = Object.freeze({ ...RULE_SET, frozenAt: '2026-10-01T00:00:00+05:30', constantsHash: ruleSetIdentity().constantsHash });
const UNFROZEN = Object.freeze({ ...RULE_SET, frozenAt: null, constantsHash: null });
const GOLDEN = {
  dataDate: '2026-10-05', sealedAt: '2026-10-06T03:22:00.000Z', ruleSetId: 'rs-0123456789ab', constantsHash: 'c'.repeat(64), universeDate: '2026-10-05',
  coverage: { members: 2, withBar: 2 },
  buying: [{ rank: 1, symbol: 'HINDALCO', zoneLow: '690.00', zoneHigh: '701.20', baseDate: '2026-09-30', zoneDay: 3, close: '700.00', volumeRatioHundredths: 215 }],
  selling: [],
  reasons: { HINDALCO: { buying: { reason: 'shortlisted', rank: 1 }, selling: { reason: 'no_zone' } }, 'M&M': { buying: { reason: 'illiquid' }, selling: { reason: 'illiquid' } } },
  prevHash: GENESIS_HASH,
};

/** SYNA's rows with a bullish base on 07 Oct, or on `baseDate` (zone 880.00–889.00), under its 886.00 close of 12 Oct. */
function rowsOf(k, sessions, baseDate = '2026-10-07') {
  return memberRows(k, sessions).map((r) => {
    if (MEMBERS[k].symbol !== 'SYNA') return r;
    if (r.date === baseDate) return { ...r, open: '881.00', high: '890.00', low: '880.00', close: '889.00', volume: 10000000 };
    if (r.date === '2026-10-08') return { ...r, open: '889.00', high: '892.00', low: '885.00', close: '890.00' };
    return r;
  });
}

/** Write every member's bars through `through` (none of D for the members in `gaps`), as bars:fetch leaves them. */
async function fetchThrough(store, through, version, { gaps = [], baseDate } = {}) {
  const fetchedAt = `${through === '2026-10-12' ? '2026-10-13' : '2026-10-14'}T08:30:00+05:30`;
  for (const [k, m] of MEMBERS.entries()) {
    const sessions = SESSIONS.filter((d) => d >= '2023-10-12' && d <= through && !(gaps.includes(m.symbol) && d === through));
    const bars = rowsOf(k, sessions, baseDate).map((r) => ({ sessionDate: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume, closeCheck: 'unchecked',
      missingInSourceSince: null, revision: 1, firstRetrievedAt: fetchedAt, retrievedAt: fetchedAt, runId: RUN, provenance: 'synthetic' }));
    await store.replaceSeries({ bars, state: {
      instrumentKey: `NSE:EQ:${m.symbol}:EQ`, symbol: m.symbol, instrumentToken: m.token, currentVersion: version, fingerprint: barsFingerprint(bars),
      firstSession: bars[0].sessionDate, lastSession: bars.at(-1).sessionDate, fetchedThrough: through, fetchedAt, lastReconcileAt: fetchedAt, lastRunId: RUN,
      lastOutcome: 'ok', provenance: 'synthetic' } });
  }
}

/** A local store of the synthetic universe of 12 Oct with bars through 12 Oct, and the 12 Oct (or `listsAt`) instrument lists in a kite folder. */
async function seeded({ at = '2026-10-13T09:00:00+05:30', universes = ['2026-10-12'], gaps = [], baseDate, listsAt = '2026-10-12T20:15:00+05:30' } = {}) {
  const clock = makeClock(at);
  const store = makeLocalStore({ dir: testTempDir('scan-'), now: clock.now });
  for (const date of universes) await store.putUniverseSnapshot(universeRowFor(syntheticUniverse(date), 'synthetic'));
  await fetchThrough(store, '2026-10-12', 1, { gaps, baseDate });
  const kiteDir = testTempDir('kite-');
  for (const [exchange, rows] of [['NSE', NSE_ROWS], ['NFO', NFO_ROWS]]) writeListFiles({ dir: kiteDir, exchange, text: csvOf(rows), retrievedAt: listsAt });
  const lines = [];
  const run = (argv, over = {}) => main({ argv, env: {}, print: (l) => lines.push(l), now: clock.now, store, kiteDir, ...over });
  return { clock, store, lines, run, kiteDir };
}

test('SEAL-1 canonical JSON sorts keys by code unit, writes no whitespace and refuses what JSON cannot hold exactly', () => {
  assert.equal(canonicalJson({ b: [1, 'x', null, true], a: { 'é': '₹ "q"', Z: false } }), '{"a":{"Z":false,"é":"₹ \\"q\\""},"b":[1,"x",null,true]}');
  for (const bad of [0.5, 1e21, Number.NaN, undefined, 10n, () => 1, { a: undefined }]) assert.throws(() => canonicalJson(bad), (e) => e.code === 'bad_type', String(bad));
});

test('SEAL-2 golden vector: the canonical text of a seal and SHA-256 of that text followed by the previous hash', () => {
  const text = canonicalJson(GOLDEN);
  assert.equal(text, '{"buying":[{"baseDate":"2026-09-30","close":"700.00","rank":1,"symbol":"HINDALCO","volumeRatioHundredths":215,"zoneDay":3,"zoneHigh":"701.20",'
    + '"zoneLow":"690.00"}],"constantsHash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","coverage":{"members":2,"withBar":2},"dataDate":"2026-10-05",'
    + '"prevHash":"0000000000000000000000000000000000000000000000000000000000000000","reasons":{"HINDALCO":{"buying":{"rank":1,"reason":"shortlisted"},'
    + '"selling":{"reason":"no_zone"}},"M&M":{"buying":{"reason":"illiquid"},"selling":{"reason":"illiquid"}}},"ruleSetId":"rs-0123456789ab",'
    + '"sealedAt":"2026-10-06T03:22:00.000Z","selling":[],"universeDate":"2026-10-05"}');
  assert.equal(sealHash(text, GOLDEN.prevHash), '1763a383f935ee3de6d664c24c9931d6ffa478f24adbb9e325c9afef4877c6c8');
  assert.match(ruleSetIdentity().ruleSetId, /^rs-[0-9a-f]{12}$/);
  assert.equal(ruleSetIdentity().ruleSetId, `rs-${ruleSetIdentity().constantsHash.slice(0, 12)}`);
  assert.deepEqual([RULE_SET.constantsHash, ruleSetIdentity().ruleSetId], [ruleSetIdentity().constantsHash, 'rs-720102371efd'],
    'the frozen rule set: a constant changed after the freeze breaks its pinned hash (a new rule set, never an edit)');
});

test('SEAL-3 npm run scan: a dry run prints the lists and writes nothing; an unfrozen or changed rule set seals nothing', async () => {
  assert.deepEqual(parseScanArgs(['--', '--store', 'local', '--dry-run']), { store: 'local', dryRun: true });
  assert.throws(() => parseScanArgs(['--store']), (e) => e.code === 'config_invalid');
  assert.throws(() => parseScanArgs(['--date', '2026-10-12']), (e) => e.code === 'config_invalid');
  const w = await seeded();
  const dry = await w.run(['--dry-run'], { ruleSet: UNFROZEN });
  assert.equal(dry.ok, true, w.lines.join('\n'));
  assert.deepEqual(dry.seal.buying, [{ rank: 1, symbol: 'SYNA', zoneLow: '880.00', zoneHigh: '889.00', baseDate: '2026-10-07', zoneDay: 3, close: '886.00',
    volumeRatioHundredths: dry.seal.buying[0].volumeRatioHundredths }], 'the zone rounds to SYNA\'s 0.05 tick from the saved list');
  assert.deepEqual([dry.seal.dataDate, dry.seal.universeDate, dry.seal.coverage], ['2026-10-12', '2026-10-12', { members: 4, withBar: 4 }]);
  assert.ok(w.lines.includes(`Rule set ${ruleSetIdentity().ruleSetId} · constants ${ruleSetIdentity().constantsHash} · dry run, nothing written · rule set is not frozen`));
  assert.ok(w.lines.some((l) => /^ {2}1 SYNA · zone ₹880\.00–₹889\.00 · base 07 Oct 2026, zone day 3 · close ₹886\.00 · volume \d+\.\d\d× the 20-session median$/.test(l)));
  assert.ok(w.lines.some((l) => l.startsWith('Gates buying · shortlisted 1 · ')));
  assert.deepEqual(await w.store.getSeals({ ruleSetId: ruleSetIdentity().ruleSetId }), []);
  assert.deepEqual((await w.store.status()).counts.call_seals, 0);

  w.lines.length = 0;
  assert.deepEqual(await w.run([], { ruleSet: UNFROZEN }), { ok: false, sealed: false });
  assert.match(w.lines[0], /^Rule set rs-[0-9a-f]{12} is not frozen: nothing is sealed\./);
  assert.deepEqual(await w.run([], { ruleSet: { ...FROZEN, frozenAt: '2026-10-20T00:00:00+05:30' } }), { ok: false, sealed: false });
  assert.match(w.lines.at(-1), /freezes at 2026-10-20T00:00:00\+05:30: nothing is sealed/);
  const changed = { ...FROZEN, constants: { ...FROZEN.constants, 'gates-daily-1': { ...FROZEN.constants['gates-daily-1'], capPerSide: 6 } } };
  assert.deepEqual(await w.run([], { ruleSet: changed }), { ok: false, sealed: false });
  assert.match(w.lines.at(-1), /no longer matches its pinned hash/);
  assert.equal((await w.store.status()).counts.call_seals, 0);

  w.lines.length = 0;
  const unlisted = await w.run(['--dry-run'], { kiteDir: testTempDir('kite-empty-'), ruleSet: UNFROZEN });
  assert.match(w.lines[0], /^Warning: no instrument list of 2026-10 in .*zones based in 2026-10 read tick_unknown/);
  assert.deepEqual([unlisted.seal.buying, unlisted.seal.reasons.SYNA.buying], [[], { reason: 'tick_unknown' }]);
});

test('SEAL-4 a frozen rule set seals D once, prints an already sealed day, and chains the next day to it', async () => {
  const w = await seeded();
  const { ruleSetId } = ruleSetIdentity();
  const first = await w.run([], { ruleSet: FROZEN });
  assert.equal(first.sealed, true, w.lines.join('\n'));
  const [s1] = await w.store.getSeals({ ruleSetId });
  assert.deepEqual([s1.dataDate, s1.prevHash, s1.hash, s1.sealedAt], ['2026-10-12', GENESIS_HASH, first.hash, '2026-10-13T03:30:00.000Z']);
  assert.equal(sealHash(s1.sealJson, s1.prevHash), s1.hash);
  assert.equal(s1.sealJson, canonicalJson(JSON.parse(s1.sealJson)));
  assert.deepEqual(JSON.parse(s1.sealJson), first.seal);
  assert.match(w.lines.at(-1), /^Gates selling · /);
  assert.ok(w.lines.includes(`Rule set ${ruleSetId} · constants ${FROZEN.constantsHash} · sealed · hash ${first.hash} · previous ${GENESIS_HASH}`));

  w.lines.length = 0;
  w.clock.set('2026-10-13T11:00:00+05:30');
  assert.deepEqual(await w.run([], { ruleSet: FROZEN }), { ok: true, sealed: false, alreadySealed: true });
  assert.ok(w.lines.includes(`Rule set ${ruleSetId} · constants ${FROZEN.constantsHash} · already sealed at 2026-10-13T03:30:00.000Z · hash ${first.hash}`));
  assert.equal((await w.store.getSeals({ ruleSetId })).length, 1);

  await fetchThrough(w.store, '2026-10-13', 2);
  w.clock.set('2026-10-14T09:00:00+05:30');
  const second = await w.run([], { ruleSet: FROZEN });
  assert.equal(second.sealed, true, w.lines.join('\n'));
  const seals = await w.store.getSeals({ ruleSetId });
  assert.deepEqual(seals.map((s) => [s.dataDate, s.prevHash]), [['2026-10-12', GENESIS_HASH], ['2026-10-13', s1.hash]]);
  assert.equal(sealHash(seals[1].sealJson, s1.hash), seals[1].hash);
  assert.equal(JSON.parse(seals[1].sealJson).universeDate, '2026-10-12', 'a universe at most 3 days older than D');
});

test('SEAL-5 coverage below 95% stops the scan; the universe is D\'s own snapshot, never a newer one, loaded once, and never more than 3 days older', async () => {
  const gap = await seeded({ gaps: ['SYNM'] });
  assert.deepEqual(await gap.run(['--dry-run']), { ok: false, sealed: false });
  assert.equal(gap.lines.at(-1), 'Coverage 3/4 for 12 Oct 2026 is below 95%: run npm run bars:fetch -- --store local --reconcile, then scan again.');

  const newer = await seeded({ universes: ['2026-10-12', '2026-10-13'] });
  const asked = [];
  const counted = { ...newer.store, getUniverseSnapshot: (q) => { asked.push(q.onOrBefore); return newer.store.getUniverseSnapshot(q); } };
  const dry = await newer.run(['--dry-run'], { store: counted });
  assert.equal(dry.seal.universeDate, '2026-10-12', newer.lines.join('\n'));
  assert.deepEqual(asked, ['2026-10-12'], 'after the 09:00 refresh made a newer universe, the series are still loaded once');

  const stale = await seeded({ at: '2026-10-13T09:00:00+05:30', universes: ['2026-10-08'] });
  assert.deepEqual(await stale.run(['--dry-run']), { ok: false, sealed: false });
  assert.equal(stale.lines.at(-1), 'universe-2026-10-08 is neither 2026-10-12\'s snapshot nor one at most 3 days older: run npm run bars:fetch -- --store local, then scan again.');
});

test('SEAL-7 sealedAt is when the seal is built, after the series are loaded, not when the job started', async () => {
  const w = await seeded();
  // On the real store loading takes minutes: the clock moves on before the seal is built.
  const slow = { ...w.store, getSeals: async (q) => { w.clock.advance(150000); return w.store.getSeals(q); } };
  assert.equal((await w.run([], { ruleSet: FROZEN, store: slow })).sealed, true, w.lines.join('\n'));
  const [s] = await w.store.getSeals({ ruleSetId: ruleSetIdentity().ruleSetId });
  assert.deepEqual([s.sealedAt, JSON.parse(s.sealJson).sealedAt], ['2026-10-13T03:32:30.000Z', '2026-10-13T03:32:30.000Z']);
});

test('SEAL-6 without a list of D\'s month, zones based in the month before resolve and zones based in D\'s month read tick_unknown', async () => {
  // A missed login on a month's first weekday leaves only the previous month's lists: September's, for a scan of 12 Oct.
  const september = await seeded({ listsAt: '2026-09-30T20:15:00+05:30', baseDate: '2026-09-30' });
  const dry = await september.run(['--dry-run']);
  assert.match(september.lines[0], /^Warning: no instrument list of 2026-10 in .*zones based in 2026-10 read tick_unknown/);
  assert.deepEqual(dry.seal.buying.map((c) => [c.symbol, c.zoneLow, c.zoneHigh, c.baseDate, c.zoneDay]), [['SYNA', '880.00', '889.00', '2026-09-30', 8]],
    'a September base rounds to September\'s tick');
  const october = await seeded({ listsAt: '2026-09-30T20:15:00+05:30' });
  assert.deepEqual((await october.run(['--dry-run'])).seal.reasons.SYNA.buying, { reason: 'tick_unknown' }, 'an October base has no tick yet');
});

test('SEAL-8 the NSE rule set rounds zones to NSE\'s price slabs from the stored closes and reads no instrument list (D6)', async () => {
  const w = await seeded();
  const dry = await w.run(['--dry-run'], { ruleSet: NSE_RULE_SET, kiteDir: testTempDir('no-kite-') });
  assert.equal(dry.ok, true, w.lines.join('\n'));
  assert.deepEqual(dry.seal.buying.map((c) => [c.symbol, c.zoneLow, c.zoneHigh]), [['SYNA', '880.00', '889.00']], 'SYNA closed September under ₹1,000: 0.05');
  assert.equal(dry.seal.ruleSetId, ruleSetIdentity(NSE_RULE_SET).ruleSetId);
  assert.ok(!w.lines.some((l) => l.startsWith('Warning:')), 'no instrument list is looked for');
  const kite = await w.run(['--dry-run'], { kiteDir: testTempDir('no-kite-') });
  assert.deepEqual(kite.seal.reasons.SYNA.buying, { reason: 'tick_unknown' }, 'the Kite rule set still needs the lists');
});

test('SEAL-9 the NSE rule set on an NSE store end to end: an NSE universe, NSE series, slab ticks, no Kite file read', async () => {
  const clock = makeClock('2026-10-13T08:40:00+05:30'); // after the fixture's 08:30 fetch
  const store = makeLocalStore({ dir: testTempDir('scan-nse-'), chain: 'nse', now: clock.now });
  await store.putUniverseSnapshot(nseUniverseRow('2026-10-12', MEMBERS.map((m) => m.symbol).sort()));
  await fetchThrough(store, '2026-10-12', 1);
  const lines = [];
  const dry = await main({ argv: ['--dry-run'], env: {}, print: (l) => lines.push(l), now: clock.now, store, kiteDir: testTempDir('no-kite-'), ruleSet: NSE_RULE_SET });
  assert.equal(dry.ok, true, lines.join('\n'));
  assert.deepEqual([dry.seal.dataDate, dry.seal.universeDate, dry.seal.coverage], ['2026-10-12', '2026-10-12', { members: 4, withBar: 4 }]);
  assert.deepEqual(dry.seal.buying.map((c) => [c.symbol, c.zoneLow, c.zoneHigh]), [['SYNA', '880.00', '889.00']]);
});
