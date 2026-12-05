// Every source the product needs, with an honest connection status. In fixture
// mode only the synthetic fixture source is connected and every real source is
// not_connected; every candidate provider is unverified except the Kite instrument
// list, fetched and checked on 12 Oct 2026, and NSE's end-of-day CM and F&O files and
// their lot changes, read on 4 Dec 2026 (PROBE_1B.md, T0).
import { ContractError } from './errors.js';
import { register, isRegistered } from './registry.js';
import { AVAILABILITY_KINDS, SITUATIONS, FUTURES_REASONS, CONNECTED_ONLY_REASONS } from './codes.js';
import { checkShape, plainInput } from './validate.js';
import { availabilityLookup } from './text.js';

const unverified = (name) => ({ name, verification: 'unverified' });
const verified = (name) => ({ name, verification: 'verified' });
const BROKERS = ['Kite Connect', 'DhanHQ', 'Upstox'];

export const SOURCE_REGISTRY = register({
  mode: 'fixture',
  sources: [
    { id: 'fixture', kind: 'all', connection: 'synthetic', candidates: [], cadence: 'static', entitlement: 'none', limitations: 'Synthetic demo data only; never market observations.' },
    { id: 'daily-bars', kind: 'bars', connection: 'not_connected', candidates: [verified('NSE UDiFF CM bhavcopy (end-of-day download; read 4 Dec 2026)'), ...BROKERS.map(unverified)], cadence: 'daily after close', entitlement: "NSE terms reportedly bar automated collection; broker APIs need an account; Kite's terms bar databases and permanent copies without Zerodha's permission (Market X-Ray keeps a private, deletable store; STORAGE.md)", limitations: "No last-trade time, so a daily row cannot fill Quote.exchangeTime. Kite day candles are adjusted by the source (reported, Kite forum) and kept only once final, from 08:00 IST the next day; on 12 Oct 2026 the evening candle (close 886, volume 2,319,220) missed the closing auction and post-close trades (quote 882.5, 2,605,830), so each stored close is checked against Kite's next-day previous close. 2,000 days per request is reported. Bars cannot reconstruct order books or exact volume at price." },
    { id: 'intraday-bars', kind: 'bars', connection: 'not_connected', candidates: BROKERS.map(unverified), cadence: '1-minute', entitlement: 'broker API account; Kite and Dhan charge for data; stored copies need broker permission', limitations: 'Candle prices are floats and need exact conversion. Upstox minute history starts Jan 2022. Quotas limit universe coverage.' },
    { id: 'depth', kind: 'depth', connection: 'not_connected', candidates: [unverified('Kite Connect WebSocket (5 levels)'), unverified('DhanHQ (5, 20 or 200 levels)'), unverified('Upstox (5 levels; 30 with Upstox Plus)'), unverified('NSE authorised vendor feed (L2 5 levels, L3 20 levels)')], cadence: 'streaming', entitlement: 'broker account and API keys, or an NSE data licence', limitations: 'Displayed depth only; no participant identity; no source truncation flag; exchange time whole-second (Kite) or absent (DhanHQ 20/200 levels); DhanHQ feed prices are float32; terms bar public display and stored copies.' },
    { id: 'quotes', kind: 'quote', connection: 'not_connected', candidates: BROKERS.map(unverified), cadence: 'streaming', entitlement: 'broker account and API keys', limitations: 'Last price only. REST prices are floats; Kite WebSocket paise are exact.' },
    { id: 'trade-level-volume', kind: 'trades', connection: 'not_connected', candidates: [unverified('NSE Data & Analytics historical trade data (licensed)')], cadence: 'unknown; Historical Order & Trade data reportedly 30 days after trade date', entitlement: 'paid NSE licence', limitations: 'Paid dataset; the reported undertaking bars commercial and trading use; needed before any profile can be labelled exact.' },
    { id: 'institutional-disclosures', kind: 'institutional', connection: 'not_connected', candidates: [unverified('NSE bulk and block deals (manual download)')], cadence: 'same trading day after market hours (reported)', entitlement: 'NSE terms reportedly bar automated collection and copying without permission', limitations: 'Reported: one combined trade-price or weighted-average column, no publication time, rows may change after release. Recalled columns show no row id or ISIN. Field mapping provisional.' },
    { id: 'participant-classification', kind: 'classification', connection: 'not_connected', candidates: [], cadence: 'unknown', entitlement: 'unverified', limitations: 'No per-client classification source found; NSE FII/DII data is reportedly aggregate only. The institutional label stays rare.' },
    { id: 'instrument-master', kind: 'instruments', connection: 'not_connected', candidates: [verified('Kite Connect instrument list'), unverified('Upstox instruments JSON (public)'), unverified('DhanHQ scrip master (public)'), unverified('NSE security master')], cadence: 'daily; Kite generates its list once a day (fetched after 09:00 IST or dated by Last-Modified)', entitlement: "Kite Connect account; Zerodha's docs recommend storing the daily list; NSE files reportedly member-only", limitations: "Current tick and lot sizes only, with no ISIN and no series column; a list's tick applies to its whole calendar month (MASTER.md); exchanges reuse derivative tokens after expiry, so tokens are used only on their list's date." },
    { id: 'futures-eod', kind: 'futures', connection: 'not_connected', candidates: [verified('NSE UDiFF F&O bhavcopy (end-of-day download; read 4 Dec 2026)'), ...BROKERS.map(unverified)], cadence: 'daily after close', entitlement: 'NSE terms reportedly bar automated collection; broker APIs need an account', limitations: 'Named contracts only; no continuous series. Volume and OI units are undocumented for every source and may differ between sources.' },
    { id: 'sector-membership', kind: 'sectors', connection: 'not_connected', candidates: [unverified('NSE sectoral index constituents')], cadence: 'semi-annual reviews plus ad hoc changes (reported)', entitlement: 'unverified', limitations: 'Current lists only; membership history needs our own dated snapshots.' },
    { id: 'trading-calendar', kind: 'calendar', connection: 'not_connected', candidates: [unverified('NSE holiday list (yearly circular, typed into holidays/nse-<year>.json)')], cadence: 'yearly with updates', entitlement: 'unverified', limitations: 'Holidays and special sessions come as circulars (reported); no machine-readable feed found. The history engine takes sessions from the daily bars; live phases take the day\'s status from observed trading; freshness still takes latestSessionDate from the caller.' },
    { id: 'corporate-actions', kind: 'actions', connection: 'not_connected', candidates: [verified('NSE F&O lot changes (split and bonus factor; TECHM 30 Nov 2026)'), unverified('NSE corporate actions')], cadence: 'event driven', entitlement: 'unverified', limitations: 'Reportedly free-text purpose and no adjustment factor. Kite adjusts day candles itself (reported) and has no corporate-actions API, so history uses source-adjusted bars and says so.' },
    { id: 'futures-quotes', kind: 'futures', connection: 'not_connected', candidates: [unverified('Kite Connect /quote (NFO)')], cadence: 'every 60 s while npm run live runs (proposed)', entitlement: 'Kite Connect market data on your own account; display only, no stored copies', limitations: 'Named contracts only; no continuous series. Kite reports volume and open interest in underlying shares (inferred from lot multiples on 12 Oct 2026; undocumented). Intraday values cover the session so far.' },
  ],
});

export const SOURCE_IDS = Object.freeze(SOURCE_REGISTRY.sources.map((s) => s.id));

const KIND_SOURCES = Object.freeze({
  depth: Object.freeze(['depth']),
  institutional: Object.freeze(['institutional-disclosures']),
  futures: Object.freeze(['futures-eod', 'futures-quotes']),
  chart: Object.freeze(['daily-bars']),
  demo: Object.freeze(['fixture']),
});
const MISSING_TO_AVAILABILITY = Object.freeze({ LiquiditySnapshot: 'depth', InstitutionalActivity: 'institutional', InstrumentContext: 'futures', ChartZone: 'chart' });

/**
 * Connection status for an availability kind: the strongest of its sources (observed, then
 * synthetic, then not_connected). In fixture mode the fixture source counts as connected.
 */
export function connectionFor(kind, registry) {
  if (registry.mode === 'fixture') return 'synthetic';
  let best = 'not_connected';
  for (const id of KIND_SOURCES[kind] ?? []) {
    const source = registry.sources.find((s) => s.id === id);
    if (source && STRENGTH[source.connection] > STRENGTH[best]) best = source.connection;
  }
  return best;
}

/** The sources that can answer for each evidence kind, as listed in DATA_CONTRACT.md. */
export const SOURCES_FOR_KIND = Object.freeze({
  Quote: Object.freeze(['quotes']),
  ChartZone: Object.freeze(['daily-bars', 'intraday-bars']),
  LiquiditySnapshot: Object.freeze(['depth']),
  InstitutionalActivity: Object.freeze(['institutional-disclosures']),
  VolumeProfile: Object.freeze(['trade-level-volume', 'intraday-bars']),
  VolumeContext: Object.freeze(['intraday-bars', 'daily-bars']),
  InstrumentContext: Object.freeze(['futures-eod', 'futures-quotes']),
  DailyBarSeries: Object.freeze(['daily-bars']),
  PriceVolumeEvent: Object.freeze(['daily-bars']),
  HistoricalMatchSet: Object.freeze(['daily-bars']),
  EventOutcome: Object.freeze(['daily-bars']),
});

const STRENGTH = Object.freeze({ not_connected: 0, synthetic: 1, observed: 2 });

/**
 * Connection status for a record kind: the strongest of the sources that can answer for it
 * (observed, then synthetic, then not_connected). In fixture mode every source counts as synthetic.
 */
export function sourceConnectionFor(recordKind, registry) {
  requireRegistry(registry, 'sourceConnectionFor');
  if (registry.mode === 'fixture') return 'synthetic';
  let best = 'not_connected';
  for (const id of SOURCES_FOR_KIND[recordKind] ?? []) {
    const source = registry.sources.find((s) => s.id === id);
    if (source && STRENGTH[source.connection] > STRENGTH[best]) best = source.connection;
  }
  return best;
}

function requireRegistry(registry, where = 'availabilityText') {
  if (!isRegistered(registry) || !Array.isArray(registry.sources)) {
    throw new ContractError({ kind: where, field: 'registry', code: 'ctx_required', problem: 'a source registry is required',
      got: registry, expected: 'SOURCE_REGISTRY or a registry built with makeSourceRegistry()', hint: 'Pass the registry explicitly.' });
  }
  return registry;
}

/** Build a registry for a different mode (for example a live run) from the default one. */
export function makeSourceRegistry(options) {
  const input = plainInput(options, { kind: 'makeSourceRegistry' });
  checkShape('makeSourceRegistry', input, ['mode'], ['connections']);
  const { mode } = input;
  const connections = input.connections ?? {};
  checkShape('makeSourceRegistry.connections', connections, [], SOURCE_REGISTRY.sources.map((s) => s.id));
  if (!['fixture', 'live'].includes(mode)) {
    throw new ContractError({ kind: 'makeSourceRegistry', field: 'mode', code: 'bad_enum', problem: 'mode is not fixture or live', got: mode,
      expected: 'fixture | live', hint: 'Use "fixture" for demo data.' });
  }
  return register({
    mode,
    sources: SOURCE_REGISTRY.sources.map((s) => {
      const connection = connections[s.id] ?? s.connection;
      if (!['not_connected', 'synthetic', 'observed'].includes(connection)) {
        throw new ContractError({ kind: 'makeSourceRegistry', field: `connections.${s.id}`, code: 'bad_enum', problem: 'unknown connection status', got: connection,
          expected: 'not_connected | synthetic | observed', hint: 'Use one of the documented statuses.' });
      }
      return { ...s, candidates: s.candidates.map((c) => ({ ...c })), connection };
    }),
  });
}

/**
 * Required availability wording. Accepts (kind, situation, registry) or (unavailableValue, registry).
 * A connected-only situation (no_match, no_data_for_instrument) reads "source not connected" when the source is not connected.
 */
export function availabilityText(kindOrValue, situationOrRegistry, maybeRegistry) {
  let kind;
  let situation;
  let registry;
  if (isRegistered(kindOrValue) && kindOrValue.kind === 'Unavailable') {
    kind = MISSING_TO_AVAILABILITY[kindOrValue.missingKind];
    situation = kindOrValue.reasonCode;
    registry = situationOrRegistry;
    if (kind === undefined) {
      throw new ContractError({ kind: 'availabilityText', field: 'missingKind', code: 'bad_enum', problem: 'no availability wording for this kind',
        got: kindOrValue.missingKind, expected: Object.keys(MISSING_TO_AVAILABILITY).join(' | '), hint: 'Use evidenceLine() for other missing kinds.' });
    }
  } else {
    kind = kindOrValue;
    situation = situationOrRegistry;
    registry = maybeRegistry;
  }
  requireRegistry(registry);
  if (!AVAILABILITY_KINDS.includes(kind)) {
    throw new ContractError({ kind: 'availabilityText', field: 'kind', code: 'bad_enum', problem: 'unknown availability kind', got: kind,
      expected: AVAILABILITY_KINDS.join(' | '), hint: 'Use one of the documented kinds.' });
  }
  if (!SITUATIONS.includes(situation) && !FUTURES_REASONS.includes(situation)) {
    throw new ContractError({ kind: 'availabilityText', field: 'situation', code: 'bad_enum', problem: 'unknown situation', got: situation,
      expected: [...SITUATIONS, ...FUTURES_REASONS].join(' | '), hint: 'Use one of the documented situations.' });
  }
  let effective = situation;
  if (CONNECTED_ONLY_REASONS.includes(situation) && connectionFor(kind, registry) === 'not_connected') effective = 'not_connected';
  const text = availabilityLookup(kind, effective);
  if (text === undefined) {
    throw new ContractError({ kind: 'availabilityText', field: 'situation', code: 'bad_enum', problem: 'no wording for this kind and situation',
      got: `${kind}/${effective}`, expected: 'a documented combination (SPEC.md availability table)', hint: 'Check the kind and situation pair.' });
  }
  return text;
}
