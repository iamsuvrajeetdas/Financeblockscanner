// Machine-readable codes of the slice 4 live adapter (ticker.js, live-map.js and the
// live store), each with one plain sentence. A record that fails construction keeps
// its ContractError code instead (src/codes.js); both kinds reach logs and the lookup.
// This module imports nothing.

/** Live adapter code -> meaning. SPEC.md §16 has one row per code. */
export const LIVE_CODES = Object.freeze({
  frame_short: 'A WebSocket message is empty, so it holds neither a heartbeat nor a packet count.',
  frame_truncated: 'A WebSocket message ends before the packets its header announces.',
  frame_trailing: 'A WebSocket message has bytes left over after the packets its header announces.',
  packet_length: 'A packet length is none of the documented 8, 28, 32, 44 or 184 bytes.',
  packet_segment_mismatch: 'A packet length does not fit its segment, because index lengths are only for indices and tradable lengths never are.',
  unsupported_segment: 'A token belongs to a segment other than NSE cash and NFO.',
  unknown_token: "A token is not in the day's watched universe.",
  out_of_order: 'A packet carries an exchange time older than the one already kept for its token.',
  not_full_mode: 'A packet is not an NSE cash packet in full mode, so it has no depth, last-trade time or exchange time.',
  no_exchange_time: 'An order book has no exchange time, and a missing time is never guessed.',
  no_trade_time: 'A quote has no last-trade time, so it cannot become a Now price.',
  exchange_after_receive: 'An exchange or trade time is later than the time the data arrived, and neither time is ever adjusted.',
  depth_gap: 'An empty depth level sits before a filled one.',
  priceless_level: 'A depth level has a quantity but no price.',
  unit_contradiction: 'A futures quantity declared in shares is not a whole number of lots.',
  bad_rest_value: 'A REST quote field is missing or has the wrong type.',
  rest_key_missing: 'A requested instrument key is missing from the REST quote response.',
  budget_deferred: 'A stock was left for the next build cycle because this cycle used up its time budget.',
  session_expired: 'The Kite session has expired, as every access token does at 06:00 IST.',
  too_many_instruments: 'More instruments were requested than one Kite WebSocket connection allows.',
  not_in_universe: "A symbol is not in the day's watched universe.",
  no_session_phase: 'An observed order book has no session phase.',
  indicative_price_ignored: 'An auction price changed without a new trade, so it did not become the Now price.',
  universe_outdated: "The watched universe is not for today's IST date.",
});
