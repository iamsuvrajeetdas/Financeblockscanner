// Interface words for the slice 4 stock lookup (ui/live.html): the notice, search,
// feed and day lines, coverage and the record-check lines. Evidence wording (labels,
// evidence lines, statuses, availability) never lives here; it comes from
// src/display.js and src/text.js through the shared section builders. Plain text only.
export const LIVE_COPY = Object.freeze({
  // The scan's calls are sealed once a day elsewhere (npm run scan); this page only shows the latest seal.
  notice: 'Stock lookup · the latest sealed calls are listed below · paper calls from daily bars, not advice',
  searchLabel: 'Look up a stock',
  searchPlaceholder: 'Ticker',
  show: 'Show',
  pick: 'Type a ticker from the watched list to see its price and order book.',
  notWatched: (query) => `“${query}” is not in the watched list of stocks with stock futures`,

  // One line for each state of the Kite stream, as the local server reports it.
  feed: Object.freeze({
    idle: 'Kite stream not started',
    connecting: 'Kite stream connecting',
    open: (time) => `Kite stream connected · last message ${time}`,
    waiting: (attempt, time) => `Kite stream reconnecting · attempt ${attempt} at ${time}`,
    failed: 'Kite stream stopped after repeated failures · restart npm run live',
    stopped: 'Kite stream stopped',
    restOnly: 'Kite stream off · prices from periodic quote requests',
    sessionExpired: 'Kite session expired · run npm run kite:login, then restart npm run live',
    serverLost: 'Local server not reachable · is npm run live still running?',
    universeOutdated: 'Watched list is from another day · restart npm run live after npm run kite:universe',
  }),

  // The day's status comes from observed trading, never from a holiday list.
  day: Object.freeze({
    session: 'Trading day: trades seen today',
    closed: 'Market day closed',
    unknown: 'Trading day not confirmed: too few trades seen today',
  }),

  clockSkew: (seconds) => `This computer's clock differs from Kite's by about ${seconds} s; order books stamped after their arrival are rejected`,
  coverageSummary: (watched, priced, excluded) => `${watched} stocks watched · ${priced} with a current price · ${excluded} excluded`,
  checkLine: (what, code, field) => `${what} · rejected by the record check: ${code}${field ? ` at ${field}` : ''}`,
  moreExcluded: (n) => `${n} more not listed`,
  storageNote: 'Prices and orders on this page are not stored: they stay in memory while npm run live runs.',
  futuresUnitsNote: 'Futures quantities are in underlying shares, as Kite reports them (inferred from lot multiples).',
  staleHint: (time) => `Not updated since ${time}`,
  demoLink: 'Open the demo screen',

  // The latest seal of the frozen rule set, as the local server reads it from the store.
  calls: Object.freeze({
    title: 'Sealed calls',
    meta: (dataDate, sealed, ruleSetId) => `From ${dataDate} bars · sealed ${sealed} · rule set ${ruleSetId}`,
    side: Object.freeze({ buying: (n) => `Buying · ${n}`, selling: (n) => `Selling · ${n}` }),
    noPrice: 'no price yet',
    plan: Object.freeze({
      buying: (entry, exit, days, dataDate) => `Paper buy at the ${entry} · paper sell at the ${exit} close, the ${days}th trading day after ${dataDate} if no holiday falls between`,
      selling: (entry, exit, days, dataDate) => `Paper short sale at the ${entry} · buy back at the ${exit} close, the ${days}th trading day after ${dataDate} if no holiday falls between`,
    }),
    notEntered: (date) => `Not entered: sealed after the ${date} closing auction`,
    why: (dataDate, close, ratio, baseDate) => `Why: on ${dataDate} it closed at ${close} with ${ratio} its usual volume (the median of the 20 sessions before), at or near the zone set on ${baseDate}`,
    mark: Object.freeze({
      buy: (date, auction) => `BUY ${date} ${auction}`,
      short: (date, auction) => `SHORT ${date} ${auction}`,
      sell: (date) => `SELL ${date} close`,
      cover: (date) => `BUY BACK ${date} close`,
    }),
    chartLabel: (symbol, low, high, entry, exit, buying) => `${symbol}: daily closes, zone ${low}–${high}, ${entry === null ? 'not entered' : `${buying ? 'paper buy' : 'paper short sale'} ${entry}`}, ${buying ? 'paper sell' : 'buy back'} ${exit} close`,
    note: 'How to read: each chart shows daily closes up to the data day, the shaded zone (a recent day of at least twice the usual volume; for buying it closed near its high, for selling near its low), today\'s price as a dot, and the paper BUY and SELL points the rules set. These are paper calls, not advice. The same rules replayed over three years of past bars are on the Calls tab\'s Overall sheet (npm run calls, then npm run ui); that replay applies today\'s F&O list to past dates.',
  }),
  buildError: (code) => `The lookup could not be built from the local server's data (${code}). Run npm test and check the npm run live terminal.`,
});
