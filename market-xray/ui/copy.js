// Interface words for the slice 2 screen: headings, buttons, empty states and section
// titles. Evidence wording (labels, evidence lines, statuses, availability) never lives
// here; it comes from src/display.js and src/text.js. All strings are plain text.
export const COPY = Object.freeze({
  timeZone: 'IST',
  sides: Object.freeze({ buying: 'Buying', selling: 'Selling' }),
  directionSetup: Object.freeze({ buying: 'Buying setup', selling: 'Selling setup' }),

  // Words that depend on whether the screen holds demo data (any synthetic setup).
  demoWords: Object.freeze({
    notice: 'Demo setups · not qualified · not ranked · no scan run',
    coverageSummary: (n) => `Demo set · ${n} ${n === 1 ? 'setup' : 'setups'} · not ranked`,
    sideCount: (n) => `${n} demo ${n === 1 ? 'setup' : 'setups'}`,
    moreThanCap: (hidden) => `${hidden} more demo ${hidden === 1 ? 'setup' : 'setups'} not shown · each list holds five`,
    emptySide: 'No demo setups on this side',
    noMatch: (query) => `No demo setups match “${query}”`,
    qualification: 'Not evaluated · demo setups have no qualification rules yet',
  }),
  realWords: Object.freeze({
    notice: 'Setups not qualified · not ranked · no scan run',
    coverageSummary: (n) => `${n} ${n === 1 ? 'setup' : 'setups'} · not ranked`,
    sideCount: (n) => `${n} ${n === 1 ? 'setup' : 'setups'}`,
    moreThanCap: (hidden) => `${hidden} more ${hidden === 1 ? 'setup' : 'setups'} not shown · each list holds five`,
    emptySide: 'No setups on this side',
    noMatch: (query) => `No setups match “${query}”`,
    qualification: 'Not evaluated · no qualification rules exist yet',
  }),
  coverageDemo: 'These are synthetic demo setups, not market observations. No qualification rules or ranking exist yet, so the lists keep demo order and show every demo setup, up to five a side.',
  coverageNoRealSource: 'No real market data source is connected.',
  coverageSourcesTitle: 'Sources',

  clearSearch: 'Clear search',

  sectorsLabel: 'Sector context',
  sectorsReason: 'not built yet',

  close: 'Close',
  detailDemoNote: 'synthetic records, not market observations',
  primaryTitle: 'Primary level',
  primaryMarker: 'primary level',
  // Evidence sections take their titles from src/text.js (MISSING_LABELS); these are the others.
  sections: Object.freeze({
    levels: 'Levels on this stock',
    chart: 'Price chart',
    history: 'Past comparisons',
    qualification: 'Qualification',
  }),
  tableHeads: Object.freeze({ price: 'Price', quantity: 'Quantity', orders: 'Orders', range: 'Price range', marker: 'Note' }),
  orderCount: (text) => `${text} orders`,
  orderCountMissing: 'not given',
  quantity: (text) => `Quantity ${text}`,
  version: (n) => `Version ${n}`,
  sourceLink: 'Source',
  sourceLinkSynthetic: (url) => `Source (synthetic example link, not opened): ${url}`,
  covered: (covered, total) => `Covered ${covered} of ${total}`,
  allocation: (rule) => `Allocation · ${rule}`,
  corrections: (note) => `Corrections · ${note}`,
  chartReason: 'no bar data loaded',
  historyReason: 'history engine not built yet',
  ruleVersion: (rule) => `Rule ${rule}`,

  sourceNames: Object.freeze({
    fixture: 'Synthetic demo data',
    'daily-bars': 'Daily bars',
    'intraday-bars': 'Intraday bars',
    depth: 'Order book depth',
    quotes: 'Quotes',
    'trade-level-volume': 'Trade-level volume',
    'institutional-disclosures': 'Bulk and block deal reports',
    'participant-classification': 'Participant classification',
    'instrument-master': 'Instrument list',
    'futures-eod': 'Futures end of day',
    'sector-membership': 'Sector membership',
    'trading-calendar': 'Trading calendar',
    'corporate-actions': 'Corporate actions',
  }),
  connection: Object.freeze({ not_connected: 'not connected', synthetic: 'synthetic', observed: 'connected' }),

  notLoaded: 'Not loaded',
  buildError: (code) => `The screen could not be built from the demo data (${code}). Run npm test to find the failing record.`,
});
