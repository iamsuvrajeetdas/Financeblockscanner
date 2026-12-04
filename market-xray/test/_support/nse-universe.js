// A sealed NSE universe (adapters/nse/universe.js) from invented stock-futures rows, as the NSE store holds it.
import { buildNseUniverse, canonicalNseUniverseJson } from '../../adapters/nse/universe.js';
import { sha256Hex } from '../../adapters/kite/files.js';
import { universeRowFor } from '../../adapters/kite/daily-bars.js';

/** One STF record per symbol, expiring at the end of the universe's month. */
export function stfRecords(date, symbols) {
  const expiry = `${date.slice(0, 7)}-28`;
  return symbols.map((symbol, i) => ({ TradDt: date, FinInstrmTp: 'STF', FinInstrmId: String(90000 + i), TckrSymb: symbol, XpryDt: expiry,
    FinInstrmNm: `${symbol}FUT`, NewBrdLotQty: '500', TtlTradgVol: '1000' }));
}

/** The F&O file fetchDay would return for those records. */
export function foFile(date, records, retrievedAt = `${date}T13:00:00.000Z`) {
  return { status: 'ok', kind: 'fo', date, url: `https://nsearchives.nseindia.com/content/fo/test-${date}.csv.zip`, retrievedAt, lastModified: null, sha256: 'f'.repeat(64), records };
}

/** Seal a draft: its contentHash is SHA-256 of the canonical JSON. */
export const sealNse = (draft) => ({ ...draft, contentHash: sha256Hex(canonicalNseUniverseJson(draft)) });

/** The store row of a sealed NSE universe of `symbols` on `date`. */
export function nseUniverseRow(date, symbols, provenance = 'synthetic') {
  return universeRowFor(sealNse(buildNseUniverse({ fo: foFile(date, stfRecords(date, symbols)), builtAt: `${date}T14:00:00.000Z` })), provenance);
}
