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
    zone: (low, high, base, day) => `Zone ${low}–${high} · base ${base}, zone day ${day}`,
    close: (date, close, ratio) => `Close ${date} ${close} · volume ${ratio} the 20-session median`,
    noPrice: 'no price yet',
    note: 'Paper calls: sealed once a day from final daily bars, before their results are known, and never changed. Not advice. Pick one to see its live price and order book; the prices here refresh while a stock is shown.',
  }),
  buildError: (code) => `The lookup could not be built from the local server's data (${code}). Run npm test and check the npm run live terminal.`,
});
