// Corporate actions on the NSE chain (eng review D3, D17 reopened after T0; PROBE_1B.md). NSE's
// PrvsClsgPric is not adjusted, but a split or bonus changes the lot size of every live stock-futures
// contract overnight. So for each underlying, the contracts listed on both D − 1 and D (the same
// FinInstrmId) are compared:
// - every lot changed to the same new lot, and open(D) ÷ prevClose(D) within ±lotMatchPct% of
//   f = old lot ÷ new lot and nearer f than 1 (the price moved with the lot; a quiet open beside a
//   small periodic revision such as 600 → 550 is not a split): a split or bonus with factor f, so the
//   bars before D are multiplied by f (volumes divided by it) and an open call is restated with them;
// - otherwise an open more than gapPct% from the previous close: a possible corporate action
//   (demerger, rights, special dividend or a news gap). The stock is unavailable while its lookback
//   window spans D, and a call open across D is voided at the last close before it;
// - otherwise a lot change is a periodic revision: logged, nothing adjusted.
// A revision on a day with a large gap is a possible corporate action too, so a demerger that also
// moves the lot is never adjusted by a wrong factor or left in. Exact integers only.
import { divRoundHalfAway } from './exact.js';
import { toPrice } from './price.js';

const at8 = (text) => {
  const p = toPrice(text);
  return BigInt(p.minor) * 10n ** BigInt(8 - p.scale);
};
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
const abs = (n) => (n < 0n ? -n : n);

/**
 * The actions of data day D from its F&O and CM UDiFF records (adapters/nse/archive.js), one per underlying at most,
 * in symbol order: { symbol, date, kind: 'split_or_bonus', factor: { num, den }, oldLot, newLot },
 * { symbol, date, kind: 'possible_corporate_action', openPpm, lots? } or { symbol, date, kind: 'lot_revision', lots, openPpm }.
 * openPpm is open(D) ÷ prevClose(D) in ppm; lots lists each changed contract [FinInstrmId, oldLot, newLot].
 * @param {{ date: string, foPrev: object[], foCur: object[], cm: object[], constants: { lotMatchPct: number, gapPct: number } }} args
 */
export function detectActions({ date, foPrev, foCur, cm, constants }) {
  const lotOf = new Map(foPrev.filter((r) => r.FinInstrmTp === 'STF').map((r) => [r.FinInstrmId, Number(r.NewBrdLotQty)]));
  const contracts = new Map();
  for (const r of foCur) {
    if (r.FinInstrmTp !== 'STF') continue;
    if (!contracts.has(r.TckrSymb)) contracts.set(r.TckrSymb, []);
    if (lotOf.has(r.FinInstrmId)) contracts.get(r.TckrSymb).push([r.FinInstrmId, lotOf.get(r.FinInstrmId), Number(r.NewBrdLotQty)]);
  }
  const eq = new Map(cm.filter((r) => r.SctySrs === 'EQ').map((r) => [r.TckrSymb, r]));
  const out = [];
  for (const symbol of [...contracts.keys()].sort()) {
    const row = eq.get(symbol);
    if (row === undefined) continue;
    const open = at8(row.OpnPric);
    const prev = at8(row.PrvsClsgPric);
    const openPpm = Number(divRoundHalfAway(open * 1000000n, prev));
    const both = contracts.get(symbol);
    const lots = both.filter(([, oldLot, newLot]) => oldLot !== newLot);
    if (lots.length > 0 && lots.length === both.length && lots.every(([, o, n]) => o === lots[0][1] && n === lots[0][2])) {
      const [, oldLot, newLot] = lots[0];
      // |open/prev − old/new| ≤ pct% of old/new, and |open/prev − old/new| < |open/prev − 1|, cross-multiplied by prev × new.
      const offF = abs(open * BigInt(newLot) - prev * BigInt(oldLot));
      if (100n * offF <= BigInt(constants.lotMatchPct) * prev * BigInt(oldLot) && offF < abs(open - prev) * BigInt(newLot)) {
        const g = gcd(oldLot, newLot);
        out.push({ symbol, date, kind: 'split_or_bonus', factor: { num: oldLot / g, den: newLot / g }, oldLot, newLot });
        continue;
      }
    }
    if (100n * abs(open - prev) > BigInt(constants.gapPct) * prev) out.push({ symbol, date, kind: 'possible_corporate_action', openPpm, ...(lots.length > 0 ? { lots } : {}) });
    else if (lots.length > 0) out.push({ symbol, date, kind: 'lot_revision', lots, openPpm });
  }
  return out;
}

/** A price × num ÷ den, rounded half away from zero to at least 2 decimals (paise), as text. */
function scaled(text, num, den) {
  const p = toPrice(text);
  const scale = Math.max(p.scale, 2);
  const minor = divRoundHalfAway(BigInt(p.minor) * 10n ** BigInt(scale - p.scale) * BigInt(num), BigInt(den));
  const digits = String(minor).padStart(scale + 1, '0');
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/**
 * Bars back-adjusted for a split or bonus: every bar before the action's date has its prices × f and its volume ÷ f
 * (rounded half away from zero); bars on or after the date are returned as they are. Other fields are kept.
 * @param {{ sessionDate: string, open: string, high: string, low: string, close: string, volume: number }[]} bars
 * @param {{ date: string, factor: { num: number, den: number } }} action
 */
export function backAdjust(bars, { date, factor: { num, den } }) {
  return bars.map((b) => (b.sessionDate >= date ? b : {
    ...b, open: scaled(b.open, num, den), high: scaled(b.high, num, den), low: scaled(b.low, num, den), close: scaled(b.close, num, den),
    volume: Number(divRoundHalfAway(BigInt(b.volume) * BigInt(den), BigInt(num))),
  }));
}

/**
 * Whether a stock is unavailable on data day D because a possible corporate action on one of `actionDates` falls inside
 * the window scanDay reads: D and the zoneLifeSessions + baselineSpanMax full sessions before it. A date on the window's
 * first session is not inside it, since every bar the scan reads is then on the same side of the action.
 * @param {{ sessions: string[], D: string, actionDates: string[], zone: { zoneLifeSessions: number, baselineSpanMax: number } }} args
 *   sessions: the calendar's full sessions in order, D among them.
 */
export function unavailableOn({ sessions, D, actionDates, zone }) {
  const pD = sessions.indexOf(D);
  const start = sessions[Math.max(0, pD - zone.zoneLifeSessions - zone.baselineSpanMax)];
  return actionDates.some((d) => d > start && d <= D);
}
