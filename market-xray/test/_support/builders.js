// Valid inputs for every constructor, independent of src/fixtures.js so a broken
// fixture fails only the fixtures test. Each builder returns a fresh object.
import { makeInstrument } from '../../src/instrument.js';

export const AS_OF = '2026-10-09T10:45:00+05:30';
export const POLICY = Object.freeze({
  maxDepthAgeMs: 60000, maxQuoteAgeMs: 60000, maxFuturesAgeMs: 26 * 3600000, maxVolumeContextAgeMs: 900000,
  latestSessionDate: '2026-10-08',
});
export const T = (hms, day = '2026-10-09') => `${day}T${hms}+05:30`;
const base = (provenance = 'observed') => ({ sourceId: 'test', provenance });

export function instrumentInput(over = {}) {
  return {
    id: 'inst-hindalco', exchange: 'NSE', segment: 'EQ', symbol: 'HINDALCO', series: 'EQ', currency: 'INR',
    tickSchedule: [{ from: '2025-01-01', tick: '0.05' }], availableAt: T('08:00:00', '2026-10-01'), ...base(), ...over,
  };
}

export function futInstrumentInput(over = {}) {
  return {
    id: 'inst-hindalco-fut', exchange: 'NSE', segment: 'FUT', symbol: 'HINDALCO26OCTFUT', series: 'FUTSTK', currency: 'INR',
    tickSchedule: [{ from: '2025-01-01', tick: '0.05' }], lotSize: 1400, underlying: 'HINDALCO', expiry: '2026-10-28',
    rollConvention: 'single-named-contract', availableAt: T('08:00:00', '2026-10-01'), ...base(), ...over,
  };
}

export const stock = (over) => makeInstrument(instrumentInput(over));
export const otherStock = () => makeInstrument(instrumentInput({ id: 'inst-tatasteel', symbol: 'TATASTEEL' }));
export const fut = (over) => makeInstrument(futInstrumentInput(over));

export function quoteInput(over = {}) {
  return { id: 'quote-1', instrument: stock(), lastPrice: '689.80', exchangeTime: T('10:44:58'), availableAt: T('10:44:59'), ...base(), ...over };
}

export function zoneInput(over = {}) {
  return {
    id: 'zone-1', instrument: stock(), direction: 'bullish', low: '684.00', high: '686.40',
    originTime: T('09:30:00'), confirmedAt: T('09:45:00'), ruleVersion: 'zone-rule-0', availableAt: T('09:45:00'), ...base(), ...over,
  };
}

const cov = (observed, expected, truncated = false) => ({ observed, expected, unit: 'levels', truncated });

export function snapshotInput(over = {}) {
  return {
    id: 'depth-1', instrument: stock(), venue: 'NSE', unit: 'shares',
    bids: [{ price: '689.75', quantity: 2400, orderCount: 3 }, { price: '686.40', quantity: 24000 }],
    asks: [{ price: '689.85', quantity: 1800 }, { price: '690.00', quantity: 9000 }],
    exchangeTime: T('10:44:50'), receiveTime: T('10:44:51'), snapshotSemantics: 'snapshot',
    coverage: { bid: cov(2, 5), ask: cov(2, 5) }, ...base(), ...over,
  };
}

export const shares = (value) => ({ value, unit: 'shares', segment: 'EQ' });
export const contracts = (value) => ({ value, unit: 'contracts', segment: 'FUT' });

export function reportInput(over = {}) {
  return {
    id: 'report-1', instrument: stock(), participant: 'Example Growth Fund (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'buy',
    price: '686.4375', priceSemantics: 'weighted_average', quantity: shares(1200000),
    eventDate: '2026-10-07', publishedAt: '2026-10-07T19:00:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-07T19:05:00+05:30', sourceLink: 'https://example.org/synthetic/bulk/2026-10-07',
    sourceEventId: 'EVT-1', sourceEventIdBasis: 'source', ...base(), ...over,
  };
}

export function profileInput(over = {}) {
  return {
    id: 'profile-1', instrument: stock(), venue: 'NSE',
    window: { start: '2026-10-08T09:15:00+05:30', end: '2026-10-08T15:30:00+05:30' }, method: 'exact',
    bins: [{ low: '684.00', high: '686.00', quantity: 400 }, { low: '686.00', high: '688.00', quantity: 600 }],
    coveredQuantity: shares(1000), totalQuantity: shares(1000), correctionsNote: 'none',
    availableAt: '2026-10-08T15:45:00+05:30', ...base(), ...over,
  };
}

export function volumeInput(over = {}) {
  return {
    id: 'volume-1', instrument: stock(), numerator: shares(280000), baseline: shares(100000),
    numeratorBucket: { sessionType: 'regular', elapsedMinutes: 90 }, baselineBucket: { sessionType: 'regular', elapsedMinutes: 90 },
    sessionDate: '2026-10-09', baselineMethod: 'median of 20 prior sessions at 90 min', ruleVersion: 'rvol-0',
    coverage: { observed: 20, expected: 20, unit: 'sessions' }, availableAt: T('10:45:00'), ...base(), ...over,
  };
}

export function futuresInput(over = {}) {
  return {
    id: 'futures-1', futures: fut(), stock: stock(), volume: contracts(4210), openInterest: contracts(18940),
    observedAt: '2026-10-08T15:30:00+05:30', coverage: { observed: 1, expected: 1, unit: 'files' },
    availableAt: '2026-10-08T18:00:00+05:30', ...base(), ...over,
  };
}

/** Copy an object without one key (for missing-field tests). */
export function without(obj, key) {
  const out = {};
  for (const k of Object.keys(obj)) if (k !== key) out[k] = obj[k];
  return out;
}
