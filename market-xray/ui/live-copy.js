// Interface words for the slice 4 stock lookup (ui/live.html): the notice, search,
// feed and day lines, coverage, the record-check lines, the sealed calls, Key info, the stock's
// own seal result, the candle chart, the watchlist, the nav and Strategies. Evidence wording (labels,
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
    loggedOut: 'Not logged in to Kite · prices start once you log in',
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
    universeNewest: (date) => `Watched list of ${date}, the newest saved · today's replaces it once npm run kite:universe builds it after 09:00`,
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
      buying: (entry, exit, days, dataDate) => `Paper buy at ${entry} · paper sell at the ${exit} close, the ${days}th trading day after ${dataDate} if no holiday falls between`,
      selling: (entry, exit, days, dataDate) => `Paper short sale at ${entry} · buy back at the ${exit} close, the ${days}th trading day after ${dataDate} if no holiday falls between`,
    }),
    why: (dataDate, close, ratio, baseDate) => `Why: on ${dataDate} it closed at ${close} with ${ratio} its usual volume (the median of the 20 sessions before), at or near the zone set on ${baseDate}`,
    mark: Object.freeze({
      buy: (date, auction) => `BUY ${date} ${auction}`,
      short: (date, auction) => `SHORT ${date} ${auction}`,
      sell: (date) => `SELL ${date} close`,
      cover: (date) => `BUY BACK ${date} close`,
    }),
    chartLabel: (symbol, low, high, entry, exit, buying) => `${symbol}: daily closes, zone ${low}–${high}, ${buying ? 'paper buy' : 'paper short sale'} ${entry}, ${buying ? 'paper sell' : 'buy back'} ${exit} close`,
    note: 'How to read: each chart shows daily closes up to the data day, the shaded zone (a recent day of at least twice the usual volume; for buying it closed near its high, for selling near its low), today\'s price as a dot, and the paper BUY and SELL points the rules set. These are paper calls, not advice. The same rules replayed over three years of past bars are on the Calls tab\'s Overall sheet (npm run calls, then npm run ui); that replay applies today\'s F&O list to past dates.',
  }),

  // Key info: the day's figures the quote carries beside its last price; the previous close is never called a close.
  keyInfo: Object.freeze({
    title: 'Key info',
    session: (date) => `Session of ${date}`,
    open: (price) => `Open ${price}`,
    high: (price) => `High ${price}`,
    low: (price) => `Low ${price}`,
    previousClose: (price) => `Previous close ${price}`,
    volume: (shares) => `${shares} shares traded`,
    none: 'no day figures in this quote',
  }),

  // The stock's own result in the latest seal (seal.reasons[symbol]): the reason src/scan.js gives each side.
  reasons: Object.freeze({
    shortlisted: (rank) => `called, rank ${rank} on this side`,
    outside_shortlist: (rank) => `passed every rule at rank ${rank}, but only the first five a side are called`,
    coverage: 'not checked: its recent daily bars are incomplete',
    stock_error: 'not checked: its daily bars failed a record check',
    corporate_action: 'not checked: possible corporate action in its recent daily bars',
    illiquid: 'not called: median traded value below ₹10 crore a session',
    volume: 'not called: volume below 1.5 times its 20-session median',
    no_zone: 'not called: no active zone from the last 10 sessions',
    tick_unknown: 'not called: no tick size is saved for its zone month',
    not_near_level: 'not called: the close is not within 2% of its zone',
    conflicting_zones: 'not called: it has zones on both sides',
  }),
  qualification: Object.freeze({
    from: (dataDate, ruleSetId) => `The latest seal, from ${dataDate} bars under rule set ${ruleSetId}:`,
    side: Object.freeze({ buying: (words) => `Buying: ${words}`, selling: (words) => `Selling: ${words}` }),
    notInSeal: (dataDate) => `Not among the stocks the ${dataDate} seal checked`,
    noSeal: 'Not evaluated: no seal is loaded (start npm run live with --store)',
  }),
  zone: Object.freeze({
    call: (side, low, high, baseDate, zoneDay, dataDate) => `${side} zone ${low}–${high}, set by the ${baseDate} session, ${zoneDay} sessions before ${dataDate}, as sealed`,
    none: (dataDate) => `No zone sealed for this stock from ${dataDate} bars:`,
  }),

  // The candle chart (ui/live-chart.js, KLineChart): its toolbar, caption and credit.
  chart: Object.freeze({
    caption: (n, from, to) => `${n} daily candles from ${from} to ${to}, drawn above with volume, MACD, RSI, Bollinger bands and EMA`,
    label: (symbol, n, from, to) => `${symbol} price chart: ${n} daily candles from ${from} to ${to}`,
    toolbar: 'Chart period and drawing tools',
    periods: Object.freeze({ day: 'D', week: 'W', month: 'M' }),
    periodNames: Object.freeze({ day: 'Daily candles', week: 'Weekly candles', month: 'Monthly candles' }),
    tools: Object.freeze({ segment: 'Trend line', horizontalStraightLine: 'Horizontal line', fibonacciLine: 'Fibonacci', clear: 'Clear drawings' }),
    credit: 'Chart: KLineChart (Apache-2.0)',
    noEngine: 'The chart engine (vendor/klinecharts.js) did not load.',
  }),
  nav: Object.freeze({ label: 'Pages', markets: 'Markets', screener: 'Screener', strategies: 'Strategies', paper: 'Paper trading and reports', login: 'Log in to Kite' }),
  // The watchlist beside the chart: the latest seal's calls, each with a sparkline of its daily closes.
  watchlist: Object.freeze({
    title: 'Watchlist',
    note: 'The latest seal\'s calls, each with its last 20 daily closes',
    close: (price, date) => `${price} · ${date} close`,
    label: (symbol, n, low, high) => `${symbol}: its last ${n} daily closes, ranging ${low}–${high}`,
    none: (dataDate) => `Watchlist: no calls were sealed from ${dataDate} bars`,
  }),
  // The frozen rule set's constants, read-only (src/rule-sets.js).
  strategies: Object.freeze({
    title: 'Strategies',
    meta: (ruleSetId, frozen) => `Rule set ${ruleSetId} · frozen ${frozen} · read-only: a change makes a new rule set`,
    groups: Object.freeze({ 'zone-daily-1': 'How a zone is found', 'gates-daily-1': 'Which stocks are called', 'call-swing-1': 'The paper trade' }),
  }),
  buildError: (code) => `The lookup could not be built from the local server's data (${code}). Run npm test and check the npm run live terminal.`,
});
