// The paper call ledger (CALL_LEDGER_SPEC.md §4-5, cut to the launch scope in NEXT_SESSION.md
// step 8): each sealed call's entry, exit, result and money, and each arm's daily book on its
// fixed ₹50 lakh, computed on read from the seals and the current daily bars. Nothing is stored,
// so a restated bar (a split during a hold) restates the results instead of showing a fake loss.
// A call enters at the first full session on or after its seal's IST date: at the open when the
// later of sealedAt and the insert time is before 09:00 IST, else at the close before 15:15 IST,
// else never; under a rule set whose call constants set lateSealEntry 'next_auction' (the NSE chain,
// sealed in the evening, eng review D14), a seal after that day's close auction enters at the next
// full session's first allowed auction instead. It exits at the close of the 5th full session after D, or earlier at an opposite
// call's entry auction; a same-side call while it is open is a repeat and opens nothing. An
// auction without a valid price (no bar, missing in source, or a close that differs) moves to the
// next auction, labelled. With entryPrices, a labelled settlement over the same seals: every call
// enters at the 09:30 IST price of the first full session after D, whenever it was sealed, and waits
// until that price is given. With voids (a possible corporate action on the NSE chain, src/corporate-actions.js), a call
// open across that day's open closes at the last valid close before it, labelled voided. Exact integers only: returns in ppm, money in integer paise held as
// plain Numbers (at most about 10^13, far below 2^53). The coin arm is drawn from the seal's own
// hash, so it is fixed at seal time; the job passes the SHA-256 draws, since src has no hash (PORT).
import { ContractError } from './errors.js';
import { comparePrice, toPrice } from './price.js';
import { istDate, istInstant, parseInstant } from './time.js';
import { barFinalAt } from './bars.js';
import { confirmedShortIndexes } from './calendar.js';
import { divRoundHalfAway, medianOfInts, ratioPpm, readArgs } from './exact.js';

const PPM = 1000000;
const SIDES = Object.freeze(['buying', 'selling']);
/** Gate reasons of a stock that failed G1 or G2: outside the coin arm's population. */
const FAILED_G1_G2 = Object.freeze(['coverage', 'stock_error', 'corporate_action', 'illiquid']);
const TWO_64 = 1n << 64n;

/**
 * The coin arm of one seal (CALL_LEDGER_SPEC.md §3.4): as many buying and selling picks as the scanner made,
 * drawn without replacement from the stocks that passed G1 and G2, in symbol code-unit order, by a forward
 * partial Fisher-Yates with rejection. u(i) is the i-th unsigned 64-bit draw, counted across both sides and
 * every rejection.
 * @param {{ seal: object, u: (i: number) => bigint }} args
 * @returns {{ buying: string[], selling: string[] }}
 */
export function coinDraw(args) {
  const { seal, u } = readArgs('coinDraw', args, ['seal', 'u']);
  const pool = Object.keys(seal.reasons).filter((s) => !FAILED_G1_G2.includes(seal.reasons[s].buying.reason)).sort();
  const nBuy = seal.buying.length;
  const n = nBuy + seal.selling.length;
  // Every scanner pick passed G1 and G2, and G6 keeps a stock on one side at most, so this is asserted, not handled.
  if (pool.length < n) {
    throw new ContractError({ kind: 'coinDraw', field: 'seal.reasons', code: 'bad_enum', problem: 'fewer stocks passed G1 and G2 than the scanner picked',
      got: pool.length, expected: `at least ${n}`, hint: 'Check the seal: every pick passes G1 and G2.' });
  }
  let i = 0;
  for (let k = 0; k < n; k += 1) {
    const m = BigInt(pool.length - k);
    const limit = (TWO_64 / m) * m;
    let x = u(i++);
    while (x >= limit) x = u(i++);
    const j = k + Number(x % m);
    [pool[k], pool[j]] = [pool[j], pool[k]];
  }
  return { buying: pool.slice(0, nBuy), selling: pool.slice(nBuy, n) };
}

/** One leg's charges in paise (§5): each rate rounded on its own; GST on the rounded brokerage, DP, exchange and SEBI charges. */
function legCost(costs, route, leg, turnoverPaise) {
  const r = costs[route];
  const charge = ([num, den]) => divRoundHalfAway(turnoverPaise * num, den);
  const fees = charge(r.exchange) + charge(r.sebi) + costs.brokeragePaise + (route === 'delivery' && leg === 'sell' ? costs.dpChargePaise : 0);
  return charge(leg === 'buy' ? r.sttBuy : r.sttSell) + (leg === 'buy' ? charge(r.stampBuy) : 0) + fees + divRoundHalfAway(fees * costs.gst[0], costs.gst[1]);
}

/** A call's money from its entry to an exit or mark price: buying is delivery, selling a futures short as the proxy. */
function money(side, entry, exit, notional, costs) {
  const move = ratioPpm(entry, exit);
  const returnPpm = side === 'buying' ? move : 0 - move;
  const pnlPaise = divRoundHalfAway(notional * returnPpm, PPM);
  const [route, open, close] = side === 'buying' ? ['delivery', 'buy', 'sell'] : ['futuresShort', 'sell', 'buy'];
  const costPaise = { entry: legCost(costs, route, open, notional), exit: legCost(costs, route, close, side === 'buying' ? notional + pnlPaise : notional - pnlPaise) };
  const netPaise = pnlPaise - costPaise.entry - costPaise.exit;
  return { returnPpm, pnlPaise, costPaise, netPaise, afterCostReturnPpm: divRoundHalfAway(netPaise * PPM, notional) };
}

/** An auction index's session date and kind: 2p is session p's open, 2p + 1 its close. */
const auctionOf = (days, x) => ({ date: days[x >> 1], auction: x % 2 === 0 ? 'open' : 'close' });

/** "HH:MM" IST on a date, in epoch milliseconds. */
const istAt = (date, hhmm) => istInstant(date, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));

/** The price of each auction of one stock's bars, or null: a missing bar, one missing in source, or a close that differs. */
function pricesOf(rows, days) {
  const byDate = new Map((rows ?? []).map((r) => [r.sessionDate, r]));
  return (x) => {
    const bar = byDate.get(days[x >> 1]);
    if (bar === undefined || (bar.missingInSourceSince ?? null) !== null) return null;
    return x % 2 === 0 ? bar.open : bar.closeCheck === 'differs' ? null : bar.close;
  };
}

/**
 * Walk one arm's calls on one stock through its auctions (§4): exits first, then entries in seal order.
 * entryAt(c, x) is call c's entry {price, auction} at auction x, or null to keep it waiting. voidOpens: the open
 * auctions of the stock's possible corporate actions.
 */
function walkStock(calls, priceAt, entryAt, last, settle, voidOpens) {
  const arriving = calls.filter((c) => c.sched !== undefined).sort((p, q) => p.sched - q.sched);
  let pos = null;
  let pending = [];
  let next = 0;
  for (let x = arriving.length === 0 ? last + 1 : arriving[0].sched; x <= last; x += 1) {
    const price = priceAt(x);
    if (pos !== null && voidOpens.has(x) && pos.entryAuction < x) {
      let y = x - 1;
      while (y > pos.entryAuction && (y % 2 === 0 || priceAt(y) === null)) y -= 1;
      settle.exit(pos, y, y === pos.entryAuction ? pos.entryPrice : priceAt(y), 'voided_corporate_action', y);
      pos = null;
    }
    if (pos !== null && x >= pos.horizon && price !== null) {
      settle.exit(pos, x, price, 'horizon', pos.horizon);
      pos = null;
    }
    for (; next < arriving.length && arriving[next].sched === x; next += 1) {
      const c = arriving[next];
      if (pos !== null && pos.side === c.side) settle.repeat(c, pos);
      else pending.push(c);
    }
    const waiting = [];
    for (const c of pending) {
      const entry = entryAt(c, x);
      if (entry === null) waiting.push(c);
      else if (x >= c.horizon) settle.notEntered(c, 'horizon_passed');
      else if (pos !== null && pos.side === c.side) settle.repeat(c, pos);
      else {
        if (pos !== null) settle.exit(pos, x, entry.price, 'opposite_call', c.sched, entry.auction);
        settle.enter(c, x, entry);
        pos = c;
      }
    }
    pending = waiting;
  }
  for (const c of pending) settle.awaiting(c);
  return pos;
}

/** One arm: every call's state and money, and the book of each full session from the first entry. */
function settleArm(calls, ctx) {
  const { days, prices, k, costs, notional } = ctx;
  const last = 2 * days.length - 1;
  const priceOf = (symbol) => {
    if (!prices.has(symbol)) prices.set(symbol, pricesOf(ctx.bars[symbol], days));
    return prices.get(symbol);
  };
  const at0930 = ctx.entryPrices !== undefined;
  for (const c of calls) {
    c.out = { dataDate: c.dataDate, side: c.side, rank: c.rank, symbol: c.symbol, status: 'awaiting_entry' };
    const after = days.findIndex((d) => d > c.dataDate);
    c.horizon = 2 * ((after < 0 ? days.length : after) + k.horizonSessions - 1) + 1;
    // 09:30 settlement: the first full session after D, at 09:30 IST, however late the seal (slot 2p: after the open, before the close).
    if (at0930) {
      if (after >= 0) c.sched = 2 * after;
      continue;
    }
    const p = days.findIndex((d) => d >= istDate(c.at));
    if (p < 0) continue;
    if (k.openBasisAllowed && c.at < istAt(days[p], k.openAuctionIst)) c.sched = 2 * p;
    else if (c.at < istAt(days[p], k.closeAuctionIst)) c.sched = 2 * p + 1;
    else if (k.lateSealEntry === 'next_auction') {
      // The next full session once it is final; until then the call waits.
      if (p + 1 < days.length) c.sched = 2 * (p + 1) + (k.openBasisAllowed ? 0 : 1);
    } else Object.assign(c.out, { status: 'not_entered', reason: 'auction_before_seal' });
  }
  const entryAtOf = (priceAt) => (at0930
    ? (c, x) => (x === c.sched ? ctx.entryPrices[c.symbol]?.[days[x >> 1]] ?? null : null)
    : (c, x) => (priceAt(x) === null ? null : { price: priceAt(x), auction: auctionOf(days, x).auction }));
  const settle = {
    enter(c, x, entry) {
      Object.assign(c.out, { status: 'open', entry: { date: days[x >> 1], auction: entry.auction, price: entry.price,
        ...(x === c.sched ? {} : { movedFrom: auctionOf(days, c.sched) }) } });
      Object.assign(c, { entryAuction: x, entryPrice: entry.price });
    },
    exit(c, x, price, reason, due, auction = auctionOf(days, x).auction) {
      const m = money(c.side, c.entryPrice, price, notional, costs);
      const result = m.returnPpm >= k.flatBandPpm ? 'correct' : m.returnPpm <= -k.flatBandPpm ? 'incorrect' : 'flat';
      Object.assign(c.out, { status: 'closed', exit: { date: days[x >> 1], auction, price, reason, ...(x === due ? {} : { movedFrom: auctionOf(days, due) }) }, ...m, result });
      c.exitAuction = x;
    },
    repeat(c, pos) { Object.assign(c.out, { status: 'repeat', repeatOf: pos.dataDate }); },
    notEntered(c, reason) { Object.assign(c.out, { status: 'not_entered', reason }); },
    awaiting(c) { c.out.due = { date: days[c.sched >> 1], auction: at0930 ? '09:30' : auctionOf(days, c.sched).auction }; },
  };
  const bySymbol = new Map();
  for (const c of calls) bySymbol.set(c.symbol, [...(bySymbol.get(c.symbol) ?? []), c]);
  for (const [symbol, list] of bySymbol) {
    const priceAt = priceOf(symbol);
    const voidOpens = new Set((ctx.voids?.[symbol] ?? []).map((d) => 2 * days.indexOf(d)).filter((x) => x >= 0));
    const open = walkStock(list, priceAt, entryAtOf(priceAt), last, settle, voidOpens);
    if (open === null) continue;
    // An open call is marked at its stock's latest valid close since entry (its entry price before one), costs estimated.
    let mark = { date: days[open.entryAuction >> 1], price: open.entryPrice, noCloseYet: true };
    for (let x = open.entryAuction | 1; x <= last; x += 2) if (priceAt(x) !== null) mark = { date: days[x >> 1], price: priceAt(x) };
    Object.assign(open.out, { mark, ...money(open.side, open.entryPrice, mark.price, notional, costs) });
  }
  for (const c of calls) {
    // Prices restated since the seal (a split or bonus): D's close today is not the sealed close.
    const bar = c.sealedClose === undefined ? undefined : (ctx.bars[c.symbol] ?? []).find((r) => r.sessionDate === c.dataDate);
    if (bar !== undefined && comparePrice(toPrice(bar.close), toPrice(c.sealedClose)) !== 0) c.out.adjusted = { sealedClose: c.sealedClose, close: bar.close };
  }
  return { calls: calls.map((c) => c.out), days: bookDays(calls, ctx, priceOf, last) };
}

/** Each full session's book from the first entry (§5): realised, open and cumulative P&L and the return on the book, before and after costs. */
function bookDays(calls, { days, notional, bookPaise, costs }, priceOf, last) {
  const held = calls.filter((c) => c.entryAuction !== undefined);
  if (held.length === 0) return [];
  const first = Math.min(...held.map((c) => c.entryAuction >> 1));
  const rows = days.slice(first).map((date) => ({ date, open: 0, realisedPaise: { before: 0, after: 0 }, openPaise: { before: 0, after: 0 } }));
  for (const c of held) {
    const priceAt = priceOf(c.symbol);
    // The entry leg's cost is realised at entry; the exit leg's at exit, estimated at the mark while open.
    rows[(c.entryAuction >> 1) - first].realisedPaise.after -= c.out.costPaise.entry;
    const end = c.exitAuction === undefined ? last : c.exitAuction;
    let mark = c.entryPrice;
    for (let p = c.entryAuction >> 1; p <= end >> 1; p += 1) {
      const close = 2 * p + 1;
      if (close >= c.entryAuction && priceAt(close) !== null) mark = priceAt(close);
      const row = rows[p - first];
      if (close >= end && c.exitAuction !== undefined) {
        row.realisedPaise.before += c.out.pnlPaise;
        row.realisedPaise.after += c.out.pnlPaise - c.out.costPaise.exit;
        break;
      }
      const m = money(c.side, c.entryPrice, mark, notional, costs);
      row.open += 1;
      row.openPaise.before += m.pnlPaise;
      row.openPaise.after += m.pnlPaise - m.costPaise.exit;
    }
  }
  const total = { before: 0, after: 0 };
  return rows.map((row) => {
    const cumulativePaise = {};
    const returnOnBookPpm = {};
    for (const basis of ['before', 'after']) {
      total[basis] += row.realisedPaise[basis];
      cumulativePaise[basis] = total[basis] + row.openPaise[basis];
      returnOnBookPpm[basis] = divRoundHalfAway(cumulativePaise[basis] * PPM, bookPaise);
    }
    return { ...row, cumulativePaise, returnOnBookPpm };
  });
}

/**
 * The ledger of every sealed call, on read.
 * @param {{ asOf: string, seals: { seal: object, hash: string, insertedAt?: string | null }[], bars: Record<string, object[]>,
 *   calendar: object, constants: object, costs: object, u?: (hash: string, i: number) => bigint,
 *   entryPrices?: Record<string, Record<string, { price: string, auction: string }>> }} args
 *   seals: one rule set's seals in data-day order (the parsed seal JSON, its hash and the store's insert time);
 *   bars: each symbol's stored bar rows ({sessionDate, open, close, closeCheck, missingInSourceSince});
 *   calendar: the universe's SessionCalendar; constants: RULE_SET.constants; costs: COSTS;
 *   u: the coin arm's draws, u(hash, i) the first 8 bytes of SHA-256 of `<hash>:<i>`; without it there is no coin arm;
 *   entryPrices: the 09:30 settlement, each symbol's entry price by session date and the minute it was taken
 *   (auction '09:30', or a later minute when that one had no trade); without it, the rule set's auction entries;
 *   voids: each symbol's dates of a possible corporate action, from src/corporate-actions.js (the NSE chain).
 * @returns {{ asOf: string, scanner: { calls: object[], days: object[] }, coin: { calls: object[], days: object[] } | null }}
 */
export function callLedger(args) {
  const a = readArgs('callLedger', args, ['asOf', 'seals', 'bars', 'calendar', 'constants', 'costs'], ['u', 'entryPrices', 'voids']);
  const asOfMs = parseInstant(a.asOf, { kind: 'callLedger', field: 'ctx.asOf' });
  const short = confirmedShortIndexes(a.calendar);
  const k = a.constants['call-swing-1'];
  // Full sessions final at asOf: a short session is never an entry, exit, mark or horizon session. With 09:30 entries,
  // a later day up to asOf's IST date counts for entries only, when a 09:30 price shows it traded (its bar is not final).
  const final = a.calendar.sessions.filter((d, i) => !short.has(i) && barFinalAt(d) <= asOfMs);
  const today = istDate(asOfMs);
  const inProgress = a.entryPrices === undefined ? [] : [...new Set(Object.values(a.entryPrices).flatMap((byDate) => Object.keys(byDate)))]
    .filter((d) => d > (final.at(-1) ?? '') && d <= today).sort();
  const days = [...final, ...inProgress];
  const ctx = { days, bars: a.bars, prices: new Map(), k, costs: a.costs, notional: 100 * k.notionalRupees, bookPaise: 100 * k.bookRupees, entryPrices: a.entryPrices,
    voids: a.voids };
  const scanner = [];
  const coin = [];
  for (const { seal, hash, insertedAt } of a.seals) {
    const at = Math.max(parseInstant(seal.sealedAt), insertedAt == null ? 0 : parseInstant(insertedAt));
    for (const side of SIDES) for (const c of seal[side]) scanner.push({ dataDate: seal.dataDate, at, side, rank: c.rank, symbol: c.symbol, sealedClose: c.close });
    if (a.u === undefined) continue;
    const draw = coinDraw({ seal, u: (i) => a.u(hash, i) });
    for (const side of SIDES) draw[side].forEach((symbol, i) => coin.push({ dataDate: seal.dataDate, at, side, rank: i + 1, symbol }));
  }
  return { asOf: a.asOf, scanner: settleArm(scanner, ctx), coin: a.u === undefined ? null : settleArm(coin, ctx) };
}

/** Counts and per-call figures of one arm's closed calls. */
function armSummary(arm) {
  const count = (status) => arm.calls.filter((c) => c.status === status).length;
  const closed = arm.calls.filter((c) => c.status === 'closed');
  const stats = (key) => {
    const values = closed.map((c) => c[key]);
    return values.length === 0 ? null : { mean: divRoundHalfAway(values.reduce((s, v) => s + v, 0), values.length), median: medianOfInts(values) };
  };
  const latest = arm.days.at(-1);
  return {
    calls: arm.calls.length, closed: closed.length, open: count('open'), awaitingEntry: count('awaiting_entry'), notEntered: count('not_entered'), repeats: count('repeat'),
    correct: closed.filter((c) => c.result === 'correct').length, incorrect: closed.filter((c) => c.result === 'incorrect').length,
    flat: closed.filter((c) => c.result === 'flat').length,
    returnPpm: stats('returnPpm'), afterCostReturnPpm: stats('afterCostReturnPpm'), returnOnBookPpm: latest === undefined ? null : latest.returnOnBookPpm,
  };
}

/**
 * The Overall figures of a ledger: per arm the counts, the mean and median return per closed call before and after costs
 * and the latest return on the book; and the scanner against the coin arm, the mean of the daily differences of their
 * after-cost means over the seal days on which both have closed calls.
 * @param {{ ledger: { scanner: object, coin: object | null } }} args
 */
export function summarizeLedger(args) {
  const { ledger } = readArgs('summarizeLedger', args, ['ledger']);
  const scanner = armSummary(ledger.scanner);
  if (ledger.coin === null) return { scanner, coin: null, paired: null };
  const means = (arm) => {
    const byDay = new Map();
    for (const c of arm.calls) if (c.status === 'closed') byDay.set(c.dataDate, [...(byDay.get(c.dataDate) ?? []), c.afterCostReturnPpm]);
    return new Map([...byDay].map(([day, v]) => [day, divRoundHalfAway(v.reduce((s, x) => s + x, 0), v.length)]));
  };
  const ours = means(ledger.scanner);
  const theirs = means(ledger.coin);
  const diffs = [...ours].filter(([day]) => theirs.has(day)).map(([day, m]) => m - theirs.get(day));
  return { scanner, coin: armSummary(ledger.coin),
    paired: { days: diffs.length, meanDifferencePpm: diffs.length === 0 ? null : divRoundHalfAway(diffs.reduce((s, v) => s + v, 0), diffs.length) } };
}
