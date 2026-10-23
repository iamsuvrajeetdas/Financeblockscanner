// A local store of the synthetic four-stock universe for the replay and Calls tests: bars
// through 12 Oct 2026 with SYNA's bullish base (07 Oct by default) under its 886.00 close of
// 12 Oct, a call there, then flat sessions with SYNA rising to 905.00 on 19 Oct, and the 12 Oct
// instrument lists. Every symbol and price is invented.
import { makeLocalStore } from '../../adapters/storage/local-store.js';
import { universeRowFor, barsFingerprint } from '../../adapters/kite/daily-bars.js';
import { writeListFiles } from '../../adapters/kite/files.js';
import { MEMBERS, SESSIONS, candlesFrom, memberRows, makeClock, syntheticUniverse } from './fake-kite.js';
import { NSE_ROWS, NFO_ROWS, csvOf } from './kite-lists.js';
import { weekdaySessions } from './history-builders.js';
import { testTempDir } from './no-network.js';

const RUN = '00000000-0000-4000-8000-000000000002';
/** SYNA after D = 12 Oct: it enters at 887.00 (the 13 Oct open) or 889.00 (its close) and exits at 905.00 on 19 Oct. */
const SYNA_AFTER = { '2026-10-13': ['887.00', '889.00'], '2026-10-14': ['889.00', '892.00'], '2026-10-15': ['892.00', '895.00'], '2026-10-16': ['895.00', '898.00'],
  '2026-10-19': ['898.00', '905.00'] };

/** Member k's rows: the synthetic series through 12 Oct with SYNA's bullish base on `baseDate`, then flat sessions (SYNA rising) through `through`. */
function rowsOf(k, through, baseDate) {
  const rows = memberRows(k, SESSIONS.filter((d) => d >= '2023-10-12' && d <= '2026-10-12')).map((r) => {
    if (MEMBERS[k].symbol !== 'SYNA') return r;
    if (r.date === baseDate) return { ...r, open: '881.00', high: '890.00', low: '880.00', close: '889.00', volume: 10000000 };
    if (r.date === '2026-10-08') return { ...r, open: '889.00', high: '892.00', low: '885.00', close: '890.00' };
    return r;
  });
  for (const date of weekdaySessions('2026-10-13', through)) {
    const [open, close] = MEMBERS[k].symbol === 'SYNA' ? SYNA_AFTER[date] : [rows.at(-1).close, rows.at(-1).close];
    const [low, high] = [open, close].sort((a, b) => Number(a) - Number(b));
    rows.push({ date, open, high, low, close, volume: 1000000 });
  }
  return rows;
}

/** Kite day candles of every member through `through`, by token, the same rows the store is seeded with. */
export function candlesThrough(through, baseDate = '2026-10-07') {
  return Object.fromEntries(MEMBERS.map((m, k) => [String(m.token), candlesFrom(rowsOf(k, through, baseDate))]));
}

/** Write every member's bars through `through` as series `version`, fetched at 08:30 IST the next weekday (as bars:fetch leaves them). */
export async function seedBars(store, { through, version = 1, baseDate = '2026-10-07' }) {
  const fetchedAt = `${weekdaySessions(through, '2026-12-31')[1]}T08:30:00+05:30`;
  for (const [k, m] of MEMBERS.entries()) {
    const bars = rowsOf(k, through, baseDate).map((r) => ({ sessionDate: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume,
      closeCheck: 'unchecked', missingInSourceSince: null, revision: 1, firstRetrievedAt: fetchedAt, retrievedAt: fetchedAt, runId: RUN, provenance: 'synthetic' }));
    await store.replaceSeries({ bars, state: {
      instrumentKey: `NSE:EQ:${m.symbol}:EQ`, symbol: m.symbol, instrumentToken: m.token, currentVersion: version, fingerprint: barsFingerprint(bars),
      firstSession: bars[0].sessionDate, lastSession: bars.at(-1).sessionDate, fetchedThrough: through, fetchedAt, lastReconcileAt: fetchedAt, lastRunId: RUN,
      lastOutcome: 'ok', provenance: 'synthetic' } });
  }
}

/** A clock at `at`, a local store with the 12 Oct universe and bars through `through`, and a kite folder with the 12 Oct lists. */
export async function callWorld({ through, at, baseDate = '2026-10-07' }) {
  const clock = makeClock(at);
  const store = makeLocalStore({ dir: testTempDir('calls-'), now: clock.now });
  await store.putUniverseSnapshot(universeRowFor(syntheticUniverse('2026-10-12'), 'synthetic'));
  await seedBars(store, { through, baseDate });
  const kiteDir = testTempDir('kite-');
  for (const [exchange, rows] of [['NSE', NSE_ROWS], ['NFO', NFO_ROWS]]) writeListFiles({ dir: kiteDir, exchange, text: csvOf(rows), retrievedAt: '2026-10-12T20:15:00+05:30' });
  return { clock, store, kiteDir };
}
