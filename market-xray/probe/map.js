// Slice 1b probe mappers: turn rows from real source files into slice 1
// constructor inputs. Pure functions; the CLI in load.js does all file access.
// Instruments come from the dated Kite instrument lists (adapters/kite/master.js,
// MASTER.md). Bhavcopy and deal column names are PROVISIONAL (recalled or from search
// excerpts, never read on an official page), so the loader prints every header and
// names missing and extra columns. Nothing here guesses a value the source does not
// give: a missing field is rejected, and every assumption is returned as text.
import {
  makeInstrument, makeVolumeContext, makeInstrumentContext, makeInstitutionalActivity, deriveSourceEventId,
  toPrice, parseDate, parseInstant, tickSizeOn, ContractError, isMultipleOf, formatPrice,
} from '../src/index.js';
import { lookupOn, instrumentInput, instrumentOn, findFutureKey } from '../adapters/kite/master.js';

export const SOURCES = Object.freeze({
  master: 'probe:kite-instruments',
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

const later = (...instants) => instants.filter(Boolean).sort((a, b) => parseInstant(a) - parseInstant(b)).at(-1);

/** Check that a price parses exactly and sits on the instrument's tick grid on a date. */
function onGrid(label, instrument, text, onDate, field) {
  return attempt(`${label} ${field}`, () => {
    const price = toPrice(text, { kind: 'probe', field });
    const step = tickSizeOn(instrument, onDate);
    if (!isMultipleOf(price, step)) {
      throw new ContractError({ kind: 'probe', field, code: 'tick_misaligned', problem: `price is off the ${formatPrice(step)} tick of the Kite list on ${onDate}`, got: text,
        expected: `a multiple of the list tick on ${onDate}`, hint: 'Check whether the Kite list is from the trade month.' });
    }
    return price;
  });
}

/**
 * Build the cash-stock Instrument and a full-session VolumeContext from one CM bhavcopy
 * row, joined to the Kite master by symbol on the row's trade date. Series and ISIN
 * come from the row, because the Kite list has neither.
 */
export function fromCmRow(row, line, master, ctx) {
  const label = `cm line ${line}`;
  const assumptions = [];
  let sessionDate;
  try { sessionDate = parseDate(row.TradDt, { kind: 'probe', field: 'TradDt' }); } catch (e) { return { records: [], rejected: [attempt(label, () => { throw e; })], assumptions }; }
  if (row.SctySrs !== 'EQ') {
    return { records: [], rejected: [reject(label, 'skipped', 'SctySrs', `series ${row.SctySrs} is not EQ; the Kite list names other series with a suffix`)], assumptions };
  }
  const key = `NSE:${row.TckrSymb}`;
  const found = attempt(`${label} master`, () => lookupOn(master, key, sessionDate));
  if (!found.ok) return { records: [], rejected: [found], assumptions };
  if (found.value.status === 'absent') {
    return { records: [], rejected: [reject(label, 'no_master_match', 'TckrSymb', `${key} is not in the Kite list covering ${sessionDate}`)], assumptions };
  }
  const instrument = attempt(`${label} Instrument`, () => makeInstrument({ ...instrumentInput(found.value, { sourceId: SOURCES.master }), isin: row.ISIN, series: row.SctySrs }));
  if (!instrument.ok) return { records: [], rejected: [instrument], assumptions };
  assumptions.push(`${key} tick and lot from ${instrument.value.sourceRef.file}: ticks follow the month rule (MASTER.md)`);
  // The Instrument loads only if its own last price sits on its tick grid; the close is a computed price, so it is only noted.
  const last = onGrid(label, instrument.value, row.LastPric, sessionDate, 'LastPric');
  if (!last.ok) return { records: [], rejected: [last], assumptions };
  const close = onGrid(label, instrument.value, row.ClsPric, sessionDate, 'ClsPric');
  if (!close.ok) assumptions.push(`${label} ClsPric ${row.ClsPric} failed the tick check (${close.code}); a computed close is noted, not refused`);
  const context = attempt(`${label} VolumeContext`, () => makeVolumeContext({
    id: `nse-cm-volume-${row.TckrSymb}-${sessionDate}`, instrument: instrument.value,
    numerator: { value: parseCount(row.TtlTradgVol), unit: 'shares', segment: 'EQ' }, baseline: null,
    numeratorBucket: { sessionType: 'regular', elapsedMinutes: null }, baselineBucket: { sessionType: 'regular', elapsedMinutes: null },
    sessionDate, baselineMethod: 'none: the probe loads one session, so no baseline', ruleVersion: 'probe-1b',
    coverage: { observed: 0, expected: 20, unit: 'sessions' }, availableAt: later(ctx.cmRetrievedAt, found.value.availableAt),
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
 * underlying: stock-future rows are tried in expiry order until one is in the Kite list.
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
    let tradeDate;
    try { tradeDate = parseDate(row.TradDt); } catch { rejected.push(reject(label, 'bad_date', 'TradDt', `unreadable trade date ${JSON.stringify(row.TradDt)}`)); continue; }
    const key = attempt(`${label} master`, () => findFutureKey(master, row.TckrSymb, expiry, tradeDate));
    // A list that does not cover the trade date fails every expiry alike, so the loop stops.
    if (!key.ok) { rejected.push(key); break; }
    if (key.value === null) { rejected.push(reject(label, 'no_master_match', 'XpryDt', `no NFO future for ${row.TckrSymb} expiring ${expiry} in the Kite list covering ${tradeDate}; trying the next expiry`)); continue; }
    const futures = attempt(`${label} Instrument`, () => instrumentOn(master, key.value, tradeDate, { sourceId: SOURCES.master }));
    if (!futures.ok) { rejected.push(futures); continue; }
    assumptions.push('futures series FUTSTK is a Market X-Ray label, not a source field; lot size from the Kite list');
    if (row.ClsPric !== undefined && row.ClsPric !== '') {
      const check = onGrid(label, futures.value, row.ClsPric, tradeDate, 'ClsPric');
      if (!check.ok) { rejected.push(check); continue; }
    } else {
      assumptions.push('no F&O price column to check the futures tick against');
    }
    const lot = futures.value.lotSize;
    const volume = parseCount(row.TtlTradgVol);
    const openInterest = parseCount(row.OpnIntrst);
    assumptions.push(unitEvidence('volume', volume, ctx.foVolumeUnit, lot), unitEvidence('open interest', openInterest, ctx.foOiUnit, lot));
    assumptions.push('F&O observation time set to 15:40 IST on the trade date: the latest reported F&O close (reported, unconfirmed), so it is never before the trades it covers');
    const context = attempt(`${label} InstrumentContext`, () => makeInstrumentContext({
      id: `nse-fo-${futures.value.symbol}-${tradeDate}`, futures: futures.value, stock,
      volume: { value: volume, unit: ctx.foVolumeUnit, segment: 'FUT' }, openInterest: { value: openInterest, unit: ctx.foOiUnit, segment: 'FUT' },
      observedAt: `${tradeDate}T15:40:00+05:30`, coverage: { observed: 1, expected: 1, unit: 'files' }, availableAt: later(ctx.foRetrievedAt, futures.value.availableAt),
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
