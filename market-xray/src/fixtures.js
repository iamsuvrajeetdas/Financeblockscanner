// SYNTHETIC DEMO DATA. Symbols and prices are copied from the FIELD v3 prototype
// (orderflow-ui/app.js) as decimal strings; none of these are market observations.
// Every record has provenance "synthetic" and sourceId "fixture"; every participant
// name contains "(synthetic)". States are deterministic at FIXTURE_AS_OF.
import {
  makeInstrument, makeQuote, makeChartZone, makeLiquiditySnapshot, makeInstitutionalActivity,
  makeVolumeProfile, makeVolumeContext, makeInstrumentContext, makeSetupCandidate, unavailable,
  deriveSourceEventId, chainId, PROPOSED_POLICY,
} from './evidence.js';
import { SOURCE_REGISTRY } from './sources.js';

export const FIXTURE_AS_OF = '2026-10-09T10:45:00+05:30';
export const FIXTURE_POLICY = Object.freeze({ ...PROPOSED_POLICY, latestSessionDate: '2026-10-08', latestFinalBarDate: '2026-10-08' });
export const FIXTURE_REGISTRY = SOURCE_REGISTRY;

const S = { sourceId: 'fixture', provenance: 'synthetic' };
const LINK = (path) => `https://example.org/synthetic/${path}`;
const T = (hms, day = '2026-10-09') => `${day}T${hms}+05:30`;

function eq(symbol, extra = {}) {
  return makeInstrument({
    id: `fx-inst-${symbol.toLowerCase()}`, exchange: 'NSE', segment: 'EQ', symbol, series: 'EQ', currency: 'INR',
    tickSchedule: [{ from: '2025-01-01', tick: '0.05' }], availableAt: T('08:00:00', '2026-10-01'), ...S, ...extra,
  });
}

export const instruments = Object.freeze({
  HINDALCO: eq('HINDALCO'),
  TATASTEEL: eq('TATASTEEL'),
  INFY: eq('INFY'),
  // A dated tick change: 0.05 until 30 Sep 2026, 0.10 from 1 Oct 2026.
  HDFCBANK: eq('HDFCBANK', { tickSchedule: [{ from: '2025-01-01', tick: '0.05' }, { from: '2026-10-01', tick: '0.10' }] }),
  ITC: eq('ITC'),
  SBIN: eq('SBIN'),
  BANKBARODA: eq('BANKBARODA'),
  JSWSTEEL: eq('JSWSTEEL'),
  HINDALCO_FUT: makeInstrument({
    id: 'fx-inst-hindalco-fut-2026-10-28', exchange: 'NSE', segment: 'FUT', symbol: 'HINDALCO26OCTFUT', series: 'FUTSTK', currency: 'INR',
    tickSchedule: [{ from: '2025-01-01', tick: '0.05' }], lotSize: 1400, underlying: 'HINDALCO', expiry: '2026-10-28',
    rollConvention: 'single-named-contract', availableAt: T('08:00:00', '2026-10-01'), ...S,
  }),
});
const I = instruments;

const quote = (symbol, price) => makeQuote({
  id: `fx-quote-${symbol.toLowerCase()}`, instrument: I[symbol], lastPrice: price,
  exchangeTime: T('10:44:58'), availableAt: T('10:44:59'), ...S,
});

export const quotes = Object.freeze({
  HINDALCO: quote('HINDALCO', '689.80'),
  TATASTEEL: quote('TATASTEEL', '159.20'),
  INFY: quote('INFY', '1879.20'),
  HDFCBANK: quote('HDFCBANK', '1694.20'),
  ITC: quote('ITC', '482.40'),
  SBIN: quote('SBIN', '813.65'),
  BANKBARODA: quote('BANKBARODA', '243.50'),
  JSWSTEEL: quote('JSWSTEEL', '1034.50'),
});

const levels = (rows) => rows.map(([price, quantity, orderCount]) => (orderCount ? { price, quantity, orderCount } : { price, quantity }));
const cov = (observed, expected, truncated = false) => ({ observed, expected, unit: 'levels', truncated });

export const snapshots = Object.freeze({
  // Current depth on both sides; the 24,000-share bid at 686.40 matches the DESIGN.md example.
  HINDALCO: makeLiquiditySnapshot({
    id: 'fx-depth-hindalco', instrument: I.HINDALCO, venue: 'NSE', unit: 'shares',
    bids: levels([['689.75', 2400, 3], ['689.70', 5000, 7], ['689.50', 3100], ['688.00', 6200], ['686.40', 24000, 11]]),
    asks: levels([['689.85', 1800, 2], ['689.90', 4200, 5], ['690.00', 9000], ['690.50', 3300], ['691.00', 7100]]),
    exchangeTime: T('10:44:50'), receiveTime: T('10:44:51'), snapshotSemantics: 'snapshot',
    coverage: { bid: cov(5, 5), ask: cov(5, 5) }, ...S,
  }),
  // Stale: observed five minutes before FIXTURE_AS_OF.
  TATASTEEL: makeLiquiditySnapshot({
    id: 'fx-depth-tatasteel', instrument: I.TATASTEEL, venue: 'NSE', unit: 'shares',
    bids: levels([['159.15', 12000], ['159.10', 8000]]),
    asks: levels([['159.25', 9000], ['161.40', 52000, 14]]),
    exchangeTime: T('10:40:00'), receiveTime: T('10:40:01'), snapshotSemantics: 'snapshot',
    coverage: { bid: cov(2, 5), ask: cov(2, 5) }, ...S,
  }),
  // Partial: the source flagged the ask side as truncated after 3 of 5 levels.
  INFY: makeLiquiditySnapshot({
    id: 'fx-depth-infy', instrument: I.INFY, venue: 'NSE', unit: 'shares',
    bids: levels([['1879.15', 600], ['1879.10', 900], ['1879.00', 1500], ['1878.50', 700], ['1878.00', 2200]]),
    asks: levels([['1879.25', 400], ['1880.00', 1200], ['1887.00', 9800, 6]]),
    exchangeTime: T('10:44:55'), receiveTime: T('10:44:56'), snapshotSemantics: 'snapshot',
    coverage: { bid: cov(5, 5), ask: cov(3, 5, true) }, ...S,
  }),
  // Upper circuit: the ask side is genuinely empty and not truncated.
  JSWSTEEL: makeLiquiditySnapshot({
    id: 'fx-depth-jswsteel-circuit', instrument: I.JSWSTEEL, venue: 'NSE', unit: 'shares',
    bids: levels([['1034.50', 88000, 40], ['1034.45', 1200]]),
    asks: [],
    exchangeTime: T('10:44:57'), receiveTime: T('10:44:58'), snapshotSemantics: 'snapshot',
    coverage: { bid: cov(2, 5), ask: cov(0, 5) }, ...S,
  }),
});

const zone = (symbol, direction, low, high, extra = {}) => makeChartZone({
  id: `fx-zone-${symbol.toLowerCase()}`, instrument: I[symbol], direction, low, high,
  originTime: T('09:30:00'), confirmedAt: T('09:45:00'), ruleVersion: 'zone-rule-0 (proposed)', availableAt: T('09:45:00'), ...S, ...extra,
});

export const zones = Object.freeze({
  HINDALCO: zone('HINDALCO', 'bullish', '684.00', '686.40'),
  TATASTEEL: zone('TATASTEEL', 'bearish', '161.40', '162.10'),
  INFY: zone('INFY', 'bearish', '1887.00', '1891.00'),
  HDFCBANK: zone('HDFCBANK', 'bullish', '1687.50', '1690.00'),
  ITC: zone('ITC', 'bullish', '479.30', '481.00'),
  // Expired: invalidated before FIXTURE_AS_OF (FIELD v3 marked this zone inactive).
  BANKBARODA: zone('BANKBARODA', 'bullish', '247.00', '249.00', { invalidatedAt: T('10:05:00') }),
});

const hindalcoBuyId = deriveSourceEventId({ publication: 'synthetic-bulk-2026-10-07', rowOrdinal: 14, participant: 'Example Growth Fund (synthetic)' });
const hdfcV1Id = deriveSourceEventId({ publication: 'synthetic-bulk-2026-10-06', rowOrdinal: 3, participant: 'Example Value Fund (synthetic)' });
const hdfcV2Id = deriveSourceEventId({ publication: 'synthetic-bulk-2026-10-08', rowOrdinal: 7, participant: 'Example Value Fund (synthetic)' });

const shares = (value) => ({ value, unit: 'shares', segment: 'EQ' });

export const reports = Object.freeze({
  // Reported buy, unknown classification, weighted-average price, inferred end-of-day publication.
  HINDALCO_BUY: makeInstitutionalActivity({
    id: 'fx-report-hindalco-buy', instrument: I.HINDALCO, participant: 'Example Growth Fund (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'buy',
    price: '686.4375', priceSemantics: 'weighted_average', quantity: shares(1200000),
    eventDate: '2026-10-07', publishedAt: '2026-10-07T23:59:59+05:30', publicationTimeBasis: 'inferred_end_of_day',
    availableAt: '2026-10-08T07:00:00+05:30', sourceLink: LINK('bulk-deals/2026-10-07'),
    sourceEventId: hindalcoBuyId, sourceEventIdBasis: 'derived', ...S,
  }),
  // Reported sell with a documented (synthetic) classification and a source event id.
  TATASTEEL_SELL: makeInstitutionalActivity({
    id: 'fx-report-tatasteel-sell', instrument: I.TATASTEEL, participant: 'Example Pension Trust (synthetic)',
    classification: { value: 'institutional', source: 'Example classification list (synthetic)' }, activityType: 'transaction', side: 'sell',
    price: '161.70', priceSemantics: 'execution', quantity: shares(3000000),
    eventDate: '2026-10-08', publishedAt: '2026-10-08T19:30:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-08T19:35:00+05:30', sourceLink: LINK('block-deals/2026-10-08'),
    sourceEventId: 'SYN-BLK-0001', sourceEventIdBasis: 'source', ...S,
  }),
  // Side-less transaction whose source does not say whether the price is a trade or a weighted average.
  INFY_SIDELESS: makeInstitutionalActivity({
    id: 'fx-report-infy-sideless', instrument: I.INFY, participant: 'Example Holdings Ltd (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: null,
    price: '1882.10', priceSemantics: 'ambiguous', quantity: shares(400000),
    eventDate: '2026-10-08', publishedAt: '2026-10-08T20:10:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-08T20:15:00+05:30', sourceLink: LINK('bulk-deals/2026-10-08'),
    sourceEventId: 'SYN-BLK-0002', sourceEventIdBasis: 'source', ...S,
  }),
  // A corrected disclosure: version 2 changes the quantity; its derived id differs, so it names the original.
  HDFCBANK_V1: makeInstitutionalActivity({
    id: 'fx-report-hdfcbank-v1', instrument: I.HDFCBANK, participant: 'Example Value Fund (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'buy',
    price: '1689.95', priceSemantics: 'weighted_average', quantity: shares(500000),
    eventDate: '2026-10-06', publishedAt: '2026-10-06T19:00:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-06T19:05:00+05:30', sourceLink: LINK('bulk-deals/2026-10-06'),
    sourceEventId: hdfcV1Id, sourceEventIdBasis: 'derived', ...S,
  }),
  HDFCBANK_V2: makeInstitutionalActivity({
    id: 'fx-report-hdfcbank-v2', instrument: I.HDFCBANK, participant: 'Example Value Fund (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'buy',
    price: '1689.95', priceSemantics: 'weighted_average', quantity: shares(450000),
    eventDate: '2026-10-06', publishedAt: '2026-10-08T19:00:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-08T19:05:00+05:30', sourceLink: LINK('bulk-deals/2026-10-08'),
    sourceEventId: hdfcV2Id, sourceEventIdBasis: 'derived', sourceVersion: 2, supersedesSourceVersion: 1, supersedesSourceEventId: hdfcV1Id, ...S,
  }),
  // A disclosure later withdrawn by the source.
  SBIN_V1: makeInstitutionalActivity({
    id: 'fx-report-sbin-v1', instrument: I.SBIN, participant: 'Example Trading Desk (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'sell',
    price: '818.00', priceSemantics: 'execution', quantity: shares(2000000),
    eventDate: '2026-10-05', publishedAt: '2026-10-05T19:00:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-05T19:05:00+05:30', sourceLink: LINK('block-deals/2026-10-05'),
    sourceEventId: 'SYN-BLK-0042', sourceEventIdBasis: 'source', ...S,
  }),
  SBIN_V2_WITHDRAWN: makeInstitutionalActivity({
    id: 'fx-report-sbin-v2', instrument: I.SBIN, participant: 'Example Trading Desk (synthetic)',
    classification: { value: 'unknown' }, activityType: 'transaction', side: 'sell',
    price: '818.00', priceSemantics: 'execution', quantity: shares(2000000),
    eventDate: '2026-10-05', publishedAt: '2026-10-07T19:00:00+05:30', publicationTimeBasis: 'source',
    availableAt: '2026-10-07T19:05:00+05:30', sourceLink: LINK('block-deals/2026-10-07'),
    sourceEventId: 'SYN-BLK-0042', sourceEventIdBasis: 'source', sourceVersion: 2, supersedesSourceVersion: 1, status: 'withdrawn', ...S,
  }),
});

/** All versions of a report's source event among the fixtures. */
export function relatedFor(report) {
  return Object.values(reports).filter((r) => chainId(r) === chainId(report));
}

const W = (day) => ({ start: `${day}T09:15:00+05:30`, end: `${day}T15:30:00+05:30` });

export const profiles = Object.freeze({
  HINDALCO_EXACT: makeVolumeProfile({
    id: 'fx-profile-hindalco', instrument: I.HINDALCO, venue: 'NSE', window: W('2026-10-08'), method: 'exact',
    bins: [{ low: '684.00', high: '686.00', quantity: 410000 }, { low: '686.00', high: '688.00', quantity: 1240000 }, { low: '688.00', high: '690.00', quantity: 650000 }],
    coveredQuantity: shares(2300000), totalQuantity: shares(2300000), correctionsNote: 'none (synthetic)',
    availableAt: '2026-10-08T15:45:00+05:30', ...S,
  }),
  TATASTEEL_ESTIMATED: makeVolumeProfile({
    id: 'fx-profile-tatasteel', instrument: I.TATASTEEL, venue: 'NSE', window: W('2026-10-08'), method: 'estimated',
    resolution: '1-minute', allocationRule: 'bar volume spread evenly across the bar range, largest remainder',
    bins: [{ low: '158.00', high: '159.50', quantity: 3100000 }, { low: '159.50', high: '161.00', quantity: 4200000 }, { low: '161.00', high: '162.50', quantity: 1100000 }],
    coveredQuantity: shares(8400000), totalQuantity: shares(8400000), correctionsNote: 'none (synthetic)',
    availableAt: '2026-10-08T15:45:00+05:30', ...S,
  }),
  INFY_PARTIAL: makeVolumeProfile({
    id: 'fx-profile-infy', instrument: I.INFY, venue: 'NSE', window: W('2026-10-08'), method: 'exact',
    bins: [{ low: '1875.00', high: '1880.00', quantity: 600000 }, { low: '1880.00', high: '1885.00', quantity: 540000 }],
    coveredQuantity: shares(1140000), totalQuantity: shares(1450000), correctionsNote: 'two intervals missing from the trade file (synthetic)',
    availableAt: '2026-10-08T15:45:00+05:30', ...S,
  }),
});

const regular = (elapsedMinutes) => ({ sessionType: 'regular', elapsedMinutes });

export const volume = Object.freeze({
  // 2.8× usual at 10:45 (90 minutes into the session), the DESIGN.md example.
  HINDALCO: makeVolumeContext({
    id: 'fx-volume-hindalco', instrument: I.HINDALCO, numerator: shares(280000), baseline: shares(100000),
    numeratorBucket: regular(90), baselineBucket: regular(90), sessionDate: '2026-10-09',
    baselineMethod: 'median of 20 prior sessions at 90 min', ruleVersion: 'rvol-0 (proposed)',
    coverage: { observed: 20, expected: 20, unit: 'sessions' }, availableAt: '2026-10-09T10:45:00+05:30', ...S,
  }),
  // Stale: a full-session context from before the latest completed session.
  TATASTEEL: makeVolumeContext({
    id: 'fx-volume-tatasteel', instrument: I.TATASTEEL, numerator: shares(9100000), baseline: shares(4300000),
    numeratorBucket: regular(null), baselineBucket: regular(null), sessionDate: '2026-10-07',
    baselineMethod: 'median of 20 prior full sessions', ruleVersion: 'rvol-0 (proposed)',
    coverage: { observed: 20, expected: 20, unit: 'sessions' }, availableAt: '2026-10-07T15:45:00+05:30', ...S,
  }),
  // Unavailable: no baseline history.
  INFY: makeVolumeContext({
    id: 'fx-volume-infy', instrument: I.INFY, numerator: shares(210000), baseline: null,
    numeratorBucket: regular(90), baselineBucket: regular(90), sessionDate: '2026-10-09',
    baselineMethod: 'median of 20 prior sessions at 90 min', ruleVersion: 'rvol-0 (proposed)',
    coverage: { observed: 0, expected: 20, unit: 'sessions' }, availableAt: '2026-10-09T10:45:00+05:30', ...S,
  }),
});

const contracts = (value) => ({ value, unit: 'contracts', segment: 'FUT' });

export const futures = Object.freeze({
  HINDALCO: makeInstrumentContext({
    id: 'fx-futures-hindalco-oct', futures: I.HINDALCO_FUT, stock: I.HINDALCO,
    volume: contracts(4210), openInterest: contracts(18940), observedAt: '2026-10-08T15:30:00+05:30',
    coverage: { observed: 1, expected: 1, unit: 'files' }, availableAt: '2026-10-08T18:00:00+05:30', ...S,
  }),
});

// These reasons say the source answered, so they carry the registry that shows it connected (synthetic in fixture mode).
export const missing = Object.freeze({
  ITC_DEPTH: unavailable('LiquiditySnapshot', 'no_data_for_instrument', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
  ITC_REPORTS: unavailable('InstitutionalActivity', 'no_match', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
  TATASTEEL_FUTURES: unavailable('InstrumentContext', 'no_contract_in_source', { provenance: 'synthetic', registry: SOURCE_REGISTRY }),
});

const setup = (input) => makeSetupCandidate({ asOf: FIXTURE_AS_OF, ruleVersion: 'fixture-0 (no gate logic)', sourceId: 'fixture', ...input });

// Setups in display order. No gate or ranking logic exists yet (slice 5); these only
// exercise each kind of primary level and each evidence state on the slice 2 screen.
export const candidates = Object.freeze({
  // Buying setup whose primary level is the observed bid at 686.40.
  HINDALCO_BUYING: setup({
    id: 'fx-setup-hindalco-buying', instrument: I.HINDALCO, direction: 'buying',
    evidence: [snapshots.HINDALCO, zones.HINDALCO, reports.HINDALCO_BUY, volume.HINDALCO, quotes.HINDALCO, futures.HINDALCO, profiles.HINDALCO_EXACT],
    primary: { recordId: 'fx-depth-hindalco', selector: { side: 'bid', index: 4 } },
    related: relatedFor(reports.HINDALCO_BUY), reasonCodes: ['volume_above_usual', 'near_level'],
  }),
  // Selling setup whose primary level is a historical reported sell; its depth and volume are stale.
  TATASTEEL_SELLING: setup({
    id: 'fx-setup-tatasteel-selling', instrument: I.TATASTEEL, direction: 'selling',
    evidence: [reports.TATASTEEL_SELL, zones.TATASTEEL, quotes.TATASTEEL, snapshots.TATASTEEL, volume.TATASTEEL, profiles.TATASTEEL_ESTIMATED, missing.TATASTEEL_FUTURES],
    primary: { recordId: 'fx-report-tatasteel-sell' },
    related: relatedFor(reports.TATASTEEL_SELL), reasonCodes: ['fixture_placeholder'],
  }),
  // Buying setup whose primary level is a chart zone; its reported buy was corrected (version 2).
  HDFCBANK_BUYING: setup({
    id: 'fx-setup-hdfcbank-buying', instrument: I.HDFCBANK, direction: 'buying',
    evidence: [zones.HDFCBANK, reports.HDFCBANK_V2, quotes.HDFCBANK],
    primary: { recordId: 'fx-zone-hdfcbank' },
    related: relatedFor(reports.HDFCBANK_V2), reasonCodes: ['fixture_placeholder'],
  }),
  // Chart data only: no visible orders and no matching report for this stock.
  ITC_BUYING: setup({
    id: 'fx-setup-itc-buying', instrument: I.ITC, direction: 'buying',
    evidence: [zones.ITC, quotes.ITC, missing.ITC_DEPTH, missing.ITC_REPORTS],
    primary: { recordId: 'fx-zone-itc' },
    related: [], reasonCodes: ['fixture_placeholder'],
  }),
  // Buying setup on the bid at an upper circuit, where the sell side is genuinely empty.
  JSWSTEEL_BUYING: setup({
    id: 'fx-setup-jswsteel-buying', instrument: I.JSWSTEEL, direction: 'buying',
    evidence: [snapshots.JSWSTEEL, quotes.JSWSTEEL],
    primary: { recordId: 'fx-depth-jswsteel-circuit', selector: { side: 'bid', index: 0 } },
    related: [], reasonCodes: ['fixture_placeholder'],
  }),
  // Selling setup on an ask level from a side the source truncated (partial coverage).
  INFY_SELLING: setup({
    id: 'fx-setup-infy-selling', instrument: I.INFY, direction: 'selling',
    evidence: [snapshots.INFY, zones.INFY, reports.INFY_SIDELESS, volume.INFY, quotes.INFY, profiles.INFY_PARTIAL],
    primary: { recordId: 'fx-depth-infy', selector: { side: 'ask', index: 2 } },
    related: relatedFor(reports.INFY_SIDELESS), reasonCodes: ['fixture_placeholder'],
  }),
});

/** Every evidence fixture with its expected state at FIXTURE_AS_OF. */
export const EXPECTED_STATES = Object.freeze({
  'fx-quote-hindalco': 'current', 'fx-quote-tatasteel': 'current', 'fx-quote-infy': 'current', 'fx-quote-hdfcbank': 'current',
  'fx-quote-itc': 'current', 'fx-quote-sbin': 'current', 'fx-quote-bankbaroda': 'current', 'fx-quote-jswsteel': 'current',
  'fx-depth-hindalco': 'current', 'fx-depth-tatasteel': 'stale', 'fx-depth-infy': 'partial', 'fx-depth-jswsteel-circuit': 'current',
  'fx-zone-hindalco': 'current', 'fx-zone-tatasteel': 'current', 'fx-zone-infy': 'current', 'fx-zone-hdfcbank': 'current',
  'fx-zone-itc': 'current', 'fx-zone-bankbaroda': 'expired',
  'fx-report-hindalco-buy': 'historical', 'fx-report-tatasteel-sell': 'historical', 'fx-report-infy-sideless': 'historical',
  'fx-report-hdfcbank-v1': 'superseded', 'fx-report-hdfcbank-v2': 'historical',
  'fx-report-sbin-v1': 'unavailable', 'fx-report-sbin-v2': 'unavailable',
  'fx-profile-hindalco': 'historical', 'fx-profile-tatasteel': 'historical', 'fx-profile-infy': 'partial',
  'fx-volume-hindalco': 'current', 'fx-volume-tatasteel': 'stale', 'fx-volume-infy': 'unavailable',
  'fx-futures-hindalco-oct': 'current',
});

/** Every evidence record and Unavailable value, in display order. */
export const EVIDENCE_FIXTURES = Object.freeze([
  ...Object.values(quotes), ...Object.values(snapshots), ...Object.values(zones), ...Object.values(reports),
  ...Object.values(profiles), ...Object.values(volume), ...Object.values(futures), ...Object.values(missing),
]);

/** Every fixture including instruments and setup candidates. */
export const ALL_FIXTURES = Object.freeze([...Object.values(instruments), ...EVIDENCE_FIXTURES, ...Object.values(candidates)]);
