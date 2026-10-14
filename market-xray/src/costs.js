// Cost table costs-in-1 (CALL_LEDGER_SPEC.md §3.7 and §5), kept apart from the rule set:
// costs apply on read, so a corrected rate restates after-cost figures and never touches
// a seal. A rate is [numerator, denominator]: a charge on a leg is
// divRoundHalfAway(turnoverPaise × numerator, denominator). Every rate is unverified until
// checked against the exchange circulars and the user's contract note.
import { deepFreeze } from './registry.js';

export const COSTS = deepFreeze({
  id: 'costs-in-1',
  // Buying calls: delivery. STT 0.1% on each leg, stamp 0.015% on the buy leg.
  delivery: { sttBuy: [1, 1000], sttSell: [1, 1000], stampBuy: [15, 100000], exchange: [297, 10000000], sebi: [1, 1000000] },
  // Selling calls: a futures short as the proxy. STT 0.05% on the sell leg, stamp 0.002% on the buy leg.
  futuresShort: { sttBuy: [0, 1], sttSell: [5, 10000], stampBuy: [2, 100000], exchange: [173, 10000000], sebi: [1, 1000000] },
  // GST on the rounded brokerage, DP, exchange and SEBI charges.
  gst: [18, 100],
  // The user's flat charges in paise: brokerage on every order, the DP charge on the delivery sell leg only.
  brokeragePaise: 0,
  dpChargePaise: 0,
});
