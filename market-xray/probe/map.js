// Slice 1b probe mappers: turn rows from real source files into slice 1
// constructor inputs. Pure functions; the CLI in load.js does all file access.
// Column names are PROVISIONAL (recalled or from search excerpts, never read on an
// official page), so the loader prints every header and names missing and extra
// columns. Nothing here guesses a value the source does not give: a missing field
// is rejected, and every assumption the mapping makes is returned as text.
import {
  makeInstrument, makeVolumeContext, makeInstrumentContext, makeInstitutionalActivity, deriveSourceEventId,
  toPrice, parseDate, istDate, parseInstant, tickSizeOn, ContractError, isMultipleOf,
} from '../src/index.js';

export const SOURCES = Object.freeze({
  master: 'probe:upstox-instruments',
  cm: 'probe:nse-udiff-cm',
  fo: 'probe:nse-udiff-fo',
  deals: 'probe:nse-deals',
});

export const DEALS_PAGE = 'https://www.nseindia.com/report-detail/display-bulk-and-block-deals';

/** Provisional column sets: `required` must be present; `known` are expected but optional. */
export const COLUMNS = Object.freeze({
  deals: Object.freeze({ required: Object.freeze(['Date', 'Symbol', 'Client Name', 'Buy/Sell', 'Quantity Traded', 'Trade Price / Wght. Avg. Price']), known: Object.freeze(['Security Name', 'Remarks']) }),
  cm: Object.freeze({ required: Object.freeze(['TradDt', 'TckrSymb', 'SctySrs', 'ISIN', 'LastPric', 'ClsPric', 'TtlTradgVol']), known: Object.freeze([]) }),
  fo: Object.freeze({ required: Object.freeze(['TradDt', 'TckrSymb', 'FinInstrmTp', 'XpryDt', 'OpnIntrst', 'TtlTradgVol']), known: Object.freeze(['ClsPric']) }),
});

/** Upstox instrument fields used (documented on the Upstox instruments page). */
export const MASTER_FIELDS = Object.freeze({
  equity: Object.freeze(['segment', 'instrument_type', 'isin', 'trading_symbol', 'tick_size', 'lot_size']),
  future: Object.freeze(['segment', 'instrument_type', 'trading_symbol', 'tick_size', 'lot_size', 'expiry', 'underlying_symbol']),
});

/** Compare a real header with a provisional column set. */
export function columnReport(header, spec) {
  return {
    missing: spec.required.filter((c) => !header.includes(c)),
    missingKnown: spec.known.filter((c) => !header.includes(c)),
    unexpected: header.filter((c) => !spec.required.includes(c) && !spec.known.includes(c)),
  };
}

/** Run a builder and turn a ContractError into a rejection record instead of a crash. */
export function attempt(label, build) {
  try {
    return { ok: true, value: build() };
  } catch (error) {
    if (error instanceof ContractError) return { ok: false, label, code: error.code, field: `${error.kind}.${error.field}`, message: error.message };
    return { ok: false, label, code: 'probe_error', field: '', message: String(error && error.message ? error.message : error) };
  }
}

const reject = (label, code, field, message) => ({ ok: false, label, code, field, message });

const WESTERN = /^\d{1,3}(,\d{3})+$/;
const INDIAN = /^\d{1,2}(,\d{2})*,\d{3}$/;

/** Plain digits, or strict western or Indian comma grouping. Returns a safe integer or null. */
export function parseCount(text) {
  const raw = String(text ?? '').trim();
  if (!/^\d+$/.test(raw) && !WESTERN.test(raw) && !INDIAN.test(raw)) return null;
  const n = Number(raw.split(',').join(''));
  return Number.isSafeInteger(n) ? n : null;
}

/** A decimal price with optional strict comma grouping, returned without the commas (or null). */
export function priceText(text) {
  const raw = String(text ?? '').trim();
  const parts = raw.split('.');
  if (parts.length > 2) return null;
  const [intPart, frac] = parts;
  if (!/^\d+$/.test(intPart) && !WESTERN.test(intPart) && !INDIAN.test(intPart)) return null;
  if (frac !== undefined && !/^\d+$/.test(frac)) return null;
  return intPart.split(',').join('') + (frac === undefined ? '' : `.${frac}`);
}

const MONTHS = Object.freeze({ JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' });

/** NSE deal dates are recalled as DD-MON-YYYY. Accept that or ISO YYYY-MM-DD; return YYYY-MM-DD or null. */
export function dealDate(text) {
  const raw = String(text ?? '').trim();
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(raw);
  if (m) {
    const month = MONTHS[m[2].toUpperCase()];
    if (!month) return null;
    try { return parseDate(`${m[3]}-${month}-${m[1]}`); } catch { return null; }
  }
  try { return parseDate(raw); } catch { return null; }
}

const isEquity = (e) => e !== null && typeof e === 'object' && e.segment === 'NSE_EQ' && e.instrument_type === 'EQ';
const isFuture = (e) => e !== null && typeof e === 'object' && e.segment === 'NSE_FO' && e.instrument_type === 'FUT';

/**
 * Decide the master's tick unit from the NSE equity and stock-future entries only: any tick
 * below 1 means rupees, otherwise paise. An inference (the docs do not state the unit); an
 * operator can declare the unit instead.
 */
export function tickUnit(entries, declared) {
  if (declared) return { unit: declared, assumption: `master tick_size read as ${declared}, as declared on the command line` };
  const ticks = entries.filter((e) => isEquity(e) || isFuture(e)).map((e) => e.tick_size).filter((t) => typeof t === 'number' && Number.isFinite(t) && t > 0);
  if (ticks.length === 0) return { unit: null, assumption: 'no numeric tick_size on NSE equity or future entries, so the tick unit is unknown' };
  const unit = ticks.some((t) => t < 1) ? 'rupees' : 'paise';
  return { unit, assumption: `master tick_size read as ${unit}: ${unit === 'rupees' ? 'some NSE equity or future ticks are below 1' : 'every NSE equity and future tick is 1 or more'} (unit undocumented; declare --tick-unit to override)` };
}

/** A master tick value as an exact Price, or null when it is not a whole number of paise. */
export function tickPrice(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || unit === null) return null;
  const paise = unit === 'rupees' ? value * 100 : value;
  const whole = Math.round(paise);
  if (Math.abs(paise - whole) > 1e-6 || whole <= 0) return null;
  return toPrice({ minor: whole, scale: 2 });
}

/** Upstox expiry: epoch milliseconds (inferred from 13-digit samples) or an ISO date. Returns { date } or { error }. */
export function masterExpiry(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 1e11) return { error: `expiry ${value} looks like seconds, not epoch milliseconds` };
    return { date: istDate(value) };
  }
  if (typeof value === 'string') { try { return { date: parseDate(value) }; } catch { return { error: `expiry ${JSON.stringify(value)} is not a date` }; } }
  return { error: `expiry ${JSON.stringify(value)} is not a number or date` };
}

/** Index the Upstox master: NSE equities by ISIN, NSE stock futures by underlying and expiry. Duplicates are remembered, never silently replaced. */
export function indexMaster(entries, declaredUnit) {
  const equities = new Map();
  const futures = new Map();
  const duplicates = new Set();
  const expiryErrors = [];
  const { unit, assumption } = tickUnit(entries, declaredUnit);
  const put = (map, key, e) => { if (map.has(key)) duplicates.add(key); else map.set(key, e); };
  for (const e of entries) {
    if (isEquity(e) && typeof e.isin === 'string') put(equities, e.isin, e);
    if (isFuture(e) && typeof e.underlying_symbol === 'string') {
      const { date, error } = masterExpiry(e.expiry);
      if (error) expiryErrors.push(`${e.trading_symbol}: ${error}`);
      else put(futures, `${e.underlying_symbol}|${date}`, e);
    }
  }
  const assumptions = [assumption, 'master expiry read as epoch milliseconds and converted to the IST date (unit undocumented)'];
  if (expiryErrors.length > 0) assumptions.push(`${expiryErrors.length} master future(s) skipped for unreadable expiry, e.g. ${expiryErrors[0]}`);
  return { equities, futures, duplicates, unit, assumptions };
}

const later = (...instants) => instants.filter(Boolean).sort((a, b) => parseInstant(a) - parseInstant(b)).at(-1);

/**
 * A tick schedule from a current-only master. NSE reportedly reviews ticks monthly from the
 * first trading day of a month, so the entry is dated from the first day of the master's month,
 * and a row from any other month is refused rather than checked against a possibly stale tick.
 */
export function tickScheduleFor(tick, masterAsOf, tradeDate, label) {
  const masterDay = istDate(parseInstant(masterAsOf));
  if (masterDay.slice(0, 7) !== tradeDate.slice(0, 7)) {
    return { error: reject(label, 'tick_month', 'tickSchedule', `master dated ${masterDay} cannot supply the tick for ${tradeDate}: ticks are reportedly reviewed monthly; use a master from the trade month`) };
  }
  return { schedule: [{ from: `${masterDay.slice(0, 8)}01`, tick }], assumption: `tick dated from ${masterDay.slice(0, 8)}01: monthly tick review (reported, unconfirmed)` };
}

function masterTick(entry, master, label) {
  if (typeof entry.tick_size !== 'number') return { error: reject(label, 'bad_tick_type', 'tick_size', `master tick_size ${JSON.stringify(entry.tick_size)} is not a number`) };
  const tick = tickPrice(entry.tick_size, master.unit);
  if (!tick) return { error: reject(label, 'bad_tick', 'tick_size', `master tick_size ${entry.tick_size} is not a whole number of paise in unit ${master.unit}`) };
  return { tick };
}

/** Check that a price parses exactly and sits on the instrument's tick grid on a date. */
function onGrid(label, instrument, text, onDate, field) {
  return attempt(`${label} ${field}`, () => {
    const price = toPrice(text, { kind: 'probe', field });
    const step = tickSizeOn(instrument, onDate);
    if (!isMultipleOf(price, step)) {
      throw new ContractError({ kind: 'probe', field, code: 'tick_misaligned', problem: 'price is off the master tick grid', got: text,
        expected: `a multiple of the master tick on ${onDate}`, hint: 'Check the tick unit, or whether the master is from the trade month.' });
    }
    return price;
  });
}

/** Build the cash-stock Instrument and a full-session VolumeContext from one CM bhavcopy row. */
export function fromCmRow(row, line, master, ctx) {
  const label = `cm line ${line}`;
  const assumptions = [];
  const isin = row.ISIN;
  if (master.duplicates.has(isin)) return { records: [], rejected: [reject(label, 'duplicate_master', 'ISIN', `the master lists ISIN ${isin} more than once`)], assumptions };
  const entry = master.equities.get(isin);
  if (!entry) return { records: [], rejected: [reject(label, 'no_master_match', 'ISIN', `no NSE_EQ master entry for ISIN ${isin}`)], assumptions };
  if (entry.trading_symbol !== row.TckrSymb) return { records: [], rejected: [reject(label, 'master_mismatch', 'TckrSymb', `master symbol ${entry.trading_symbol} differs from bhavcopy ${row.TckrSymb} for ISIN ${isin}`)], assumptions };
  const t = masterTick(entry, master, label);
  if (t.error) return { records: [], rejected: [t.error], assumptions };
  let sessionDate;
  try { sessionDate = parseDate(row.TradDt, { kind: 'probe', field: 'TradDt' }); } catch (e) { return { records: [], rejected: [attempt(label, () => { throw e; })], assumptions }; }
  const s = tickScheduleFor(t.tick, ctx.masterAsOf, sessionDate, label);
  if (s.error) return { records: [], rejected: [s.error], assumptions };
  assumptions.push(s.assumption);
  const instrument = attempt(`${label} Instrument`, () => makeInstrument({
    id: `nse-eq-${row.TckrSymb}`, exchange: 'NSE', segment: 'EQ', symbol: row.TckrSymb, series: row.SctySrs, isin, currency: 'INR',
    tickSchedule: s.schedule, sourceId: SOURCES.master, provenance: 'observed', availableAt: ctx.masterAsOf,
  }));
  if (!instrument.ok) return { records: [], rejected: [instrument], assumptions };
  // The Instrument loads only if its own row's prices sit on its tick grid.
  const priceChecks = ['LastPric', 'ClsPric'].map((f) => onGrid(label, instrument.value, row[f], sessionDate, f)).filter((c) => !c.ok);
  if (priceChecks.length > 0) return { records: [], rejected: priceChecks, assumptions };
  const context = attempt(`${label} VolumeContext`, () => makeVolumeContext({
    id: `nse-cm-volume-${row.TckrSymb}-${sessionDate}`, instrument: instrument.value,
    numerator: { value: parseCount(row.TtlTradgVol), unit: 'shares', segment: 'EQ' }, baseline: null,
    numeratorBucket: { sessionType: 'regular', elapsedMinutes: null }, baselineBucket: { sessionType: 'regular', elapsedMinutes: null },
    sessionDate, baselineMethod: 'none: the probe loads one session, so no baseline', ruleVersion: 'probe-1b',
    coverage: { observed: 0, expected: 20, unit: 'sessions' }, availableAt: later(ctx.cmRetrievedAt, ctx.masterAsOf),
    sourceId: SOURCES.cm, provenance: 'observed', sourceRef: { file: ctx.cmFile, row: line },
  }));
  if (!context.ok) return { instrument: instrument.value, records: [instrument.value], rejected: [context], assumptions };
  assumptions.push('CM volume read as full-session shares; whether it includes closing-auction or post-close trades is unconfirmed');
  return { instrument: instrument.value, records: [instrument.value, context.value], rejected: [], assumptions };
}

/** Per-field lot evidence: a lot multiple suggests shares; a declared unit that disagrees is flagged. */
function unitEvidence(field, value, declared, lot) {
  if (value === null || !(lot > 0)) return `F&O ${field} unit declared ${declared}; no lot-size evidence`;
  const multiple = value % lot === 0;
  const suggests = multiple ? 'shares' : 'contracts';
  const agrees = declared === suggests ? 'consistent with' : 'CONTRADICTS';
  return `F&O ${field} ${value} is ${multiple ? '' : 'not '}a multiple of lot size ${lot}, which suggests ${suggests}; the declared unit ${declared} ${agrees} that (unit undocumented)`;
}

/**
 * Build the futures Instrument and an InstrumentContext from F&O bhavcopy rows for one
 * underlying: stock-future rows are tried in expiry order until one matches the master.
 */
export function fromFoRows(entries, master, stock, ctx) {
  const rejected = [];
  const assumptions = [];
  const candidates = entries.filter(({ row }) => row.TckrSymb === stock.symbol && row.FinInstrmTp === 'STF');
  if (candidates.length === 0) {
    return { records: [], rejected: [reject('fo', 'not_found', 'TckrSymb', `no stock-future (FinInstrmTp STF) row for ${stock.symbol}; the STF code is unconfirmed`)], assumptions };
  }
  const dated = [];
  for (const c of candidates) {
    let expiry = null;
    try { expiry = parseDate(c.row.XpryDt); } catch { rejected.push(reject(`fo line ${c.line}`, 'bad_date', 'XpryDt', `unreadable expiry ${JSON.stringify(c.row.XpryDt)}`)); }
    if (expiry) dated.push({ ...c, expiry });
  }
  dated.sort((a, b) => a.expiry.localeCompare(b.expiry));
  for (const { row, line, expiry } of dated) {
    const label = `fo line ${line}`;
    const key = `${row.TckrSymb}|${expiry}`;
    if (master.duplicates.has(key)) { rejected.push(reject(label, 'duplicate_master', 'XpryDt', `the master lists ${key} more than once`)); continue; }
    const entry = master.futures.get(key);
    if (!entry) { rejected.push(reject(label, 'no_master_match', 'XpryDt', `no NSE_FO FUT master entry for ${row.TckrSymb} expiring ${expiry}; trying the next expiry`)); continue; }
    const t = masterTick(entry, master, label);
    if (t.error) { rejected.push(t.error); continue; }
    let tradeDate;
    try { tradeDate = parseDate(row.TradDt); } catch { rejected.push(reject(label, 'bad_date', 'TradDt', `unreadable trade date ${JSON.stringify(row.TradDt)}`)); continue; }
    const s = tickScheduleFor(t.tick, ctx.masterAsOf, tradeDate, label);
    if (s.error) { rejected.push(s.error); continue; }
    assumptions.push(s.assumption);
    const futures = attempt(`${label} Instrument`, () => makeInstrument({
      id: `nse-fut-${entry.trading_symbol}`, exchange: 'NSE', segment: 'FUT', symbol: entry.trading_symbol, series: row.FinInstrmTp, currency: 'INR',
      tickSchedule: s.schedule, lotSize: entry.lot_size, underlying: row.TckrSymb, expiry, rollConvention: 'single-named-contract',
      sourceId: SOURCES.master, provenance: 'observed', availableAt: ctx.masterAsOf,
    }));
    if (!futures.ok) { rejected.push(futures); continue; }
    assumptions.push('futures series set to the F&O bhavcopy FinInstrmTp value (an instrument-type code, unconfirmed), because the files carry no NSE series for futures');
    if (row.ClsPric !== undefined && row.ClsPric !== '') {
      const check = onGrid(label, futures.value, row.ClsPric, tradeDate, 'ClsPric');
      if (!check.ok) { rejected.push(check); continue; }
    } else {
      assumptions.push('no F&O price column to check the futures tick against');
    }
    const volume = parseCount(row.TtlTradgVol);
    const openInterest = parseCount(row.OpnIntrst);
    assumptions.push(unitEvidence('volume', volume, ctx.foVolumeUnit, entry.lot_size), unitEvidence('open interest', openInterest, ctx.foOiUnit, entry.lot_size));
    assumptions.push('F&O observation time set to 15:40 IST on the trade date: the latest reported F&O close (reported, unconfirmed), so it is never before the trades it covers');
    const context = attempt(`${label} InstrumentContext`, () => makeInstrumentContext({
      id: `nse-fo-${entry.trading_symbol}-${tradeDate}`, futures: futures.value, stock,
      volume: { value: volume, unit: ctx.foVolumeUnit, segment: 'FUT' }, openInterest: { value: openInterest, unit: ctx.foOiUnit, segment: 'FUT' },
      observedAt: `${tradeDate}T15:40:00+05:30`, coverage: { observed: 1, expected: 1, unit: 'files' }, availableAt: later(ctx.foRetrievedAt, ctx.masterAsOf),
      sourceId: SOURCES.fo, provenance: 'observed', sourceRef: { file: ctx.foFile, row: line },
    }));
    if (!context.ok) { rejected.push(context); continue; }
    return { records: [futures.value, context.value], rejected, assumptions };
  }
  return { records: [], rejected, assumptions };
}

/**
 * Build InstitutionalActivity records from bulk or block deal rows. Each entry keeps its
 * physical file line. Prices map to 'ambiguous' (one combined trade-price or weighted-average
 * column); publication is the operator-declared date, at 23:59:59 IST at the latest.
 */
export function fromDealRows(entries, kind, instrumentsBySymbol, ctx) {
  const records = [];
  const rejected = [];
  if (!ctx.publishedOn) return { records, rejected: [reject(kind, 'published_on_required', 'publishedOn', 'declare the publication date of the deals file')], assumptions: [] };
  const assumptions = [
    `${kind} deal prices mapped to priceSemantics 'ambiguous': the column combines trade price and weighted average`,
    `${kind} deals published on ${ctx.publishedOn}, as declared on the command line, at 23:59:59 IST at the latest (inferred end of day)`,
    `${kind} deal ids derived from file, publication date and file line; rows can reportedly change after release, so corrections are not linkable`,
    `${kind} deal Quantity Traded recorded as cash-market shares (candidate mapping, unconfirmed)`,
  ];
  for (const { row, line } of entries) {
    const label = `${kind} line ${line}`;
    const eventDate = dealDate(row.Date);
    if (!eventDate) { rejected.push(reject(label, 'bad_date', 'Date', `unreadable date ${JSON.stringify(row.Date)}`)); continue; }
    const sideText = String(row['Buy/Sell'] ?? '').trim().toUpperCase();
    const side = sideText === 'BUY' ? 'buy' : sideText === 'SELL' ? 'sell' : null;
    if (side === null) { rejected.push(reject(label, 'bad_side', 'Buy/Sell', `unreadable side ${JSON.stringify(row['Buy/Sell'])}`)); continue; }
    const instrument = instrumentsBySymbol.get(row.Symbol);
    if (!instrument) { rejected.push(reject(label, 'no_instrument', 'Symbol', `${row.Symbol} is not among the loaded EQ instruments`)); continue; }
    const quantity = parseCount(row['Quantity Traded']);
    if (quantity === null) { rejected.push(reject(label, 'bad_quantity', 'Quantity Traded', `unreadable quantity ${JSON.stringify(row['Quantity Traded'])}`)); continue; }
    const price = priceText(row['Trade Price / Wght. Avg. Price']);
    if (price === null) { rejected.push(reject(label, 'bad_price', 'Trade Price / Wght. Avg. Price', `unreadable price ${JSON.stringify(row['Trade Price / Wght. Avg. Price'])}`)); continue; }
    const publishedAt = `${ctx.publishedOn}T23:59:59+05:30`;
    const remarks = row.Remarks !== undefined && row.Remarks.trim() !== '' && row.Remarks.trim() !== '-' ? row.Remarks.trim() : null;
    if (remarks) assumptions.push(`${label}: Remarks "${remarks}" left unmapped (meaning unknown)`);
    const built = attempt(label, () => makeInstitutionalActivity({
      id: `nse-${kind}-${ctx.publishedOn}-${line}`, instrument, participant: row['Client Name'], classification: { value: 'unknown' },
      activityType: 'transaction', side, price, priceSemantics: 'ambiguous',
      quantity: { value: quantity, unit: 'shares', segment: 'EQ' }, eventDate, publishedAt, publicationTimeBasis: 'inferred_end_of_day',
      availableAt: later(publishedAt, ctx.dealsRetrievedAt, ctx.masterAsOf), sourceLink: DEALS_PAGE,
      sourceEventId: deriveSourceEventId({ publication: `${ctx.dealsFile}:${kind}:${ctx.publishedOn}`, rowOrdinal: line, participant: row['Client Name'] }),
      sourceEventIdBasis: 'derived', correctionsLinkable: false, sourceId: SOURCES.deals, provenance: 'observed',
      sourceRef: { file: ctx.dealsFile, row: line },
    }));
    if (built.ok) records.push(built.value); else rejected.push(built);
  }
  return { records, rejected, assumptions };
}
