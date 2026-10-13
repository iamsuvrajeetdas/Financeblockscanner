// Strict parser for Kite WebSocket binary messages, as documented on Kite Connect's
// WebSocket page: big-endian unsigned integers, a 2-byte packet count, then each packet
// as a 2-byte length followed by its bytes; a 1-byte message is a heartbeat. Prices are
// integer paise for NSE and NFO, times are epoch seconds. A length that is not
// documented, or that does not fit the token's segment, is refused, never padded.
// Pure: DataView only, no Buffer, no clock. Every returned object is frozen.
import { LIVE_CODES } from './live-codes.js';

/** Documented packet lengths in bytes. */
export const PACKET_LENGTHS = Object.freeze({ ltp: 8, indexQuote: 28, indexFull: 32, quote: 44, full: 184 });

/** Kite segment codes: the low byte of an instrument token. */
export const SEGMENT_CODES = Object.freeze({ nse: 1, nfo: 2, cds: 3, bse: 4, bfo: 5, bcd: 6, mcx: 7, mcxsx: 8, indices: 9, nco: 12 });

const KNOWN_LENGTHS = Object.freeze(Object.values(PACKET_LENGTHS));
const DEPTH_LEVELS = 5;
const DEPTH_ENTRY_BYTES = 12;
const BUY_DEPTH_AT = 64;
const SELL_DEPTH_AT = BUY_DEPTH_AT + DEPTH_LEVELS * DEPTH_ENTRY_BYTES;

/** A refused frame or packet. `code` is a key of LIVE_CODES. */
export class TickerError extends Error {
  /** @param {{ code: string, problem: string }} details */
  constructor(details) {
    const { code, problem } = details;
    if (!Object.hasOwn(LIVE_CODES, code)) throw new TypeError(`Unknown live code ${code}`);
    super(`${code}: ${problem}. ${LIVE_CODES[code]}`);
    this.name = 'TickerError';
    this.code = code;
  }
}

/** A Uint8Array view of the input, keeping any byteOffset. */
function bytesOf(input, where) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new TypeError(`${where} needs an ArrayBuffer or a Uint8Array`);
}

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * Split one WebSocket binary message into packets.
 * @param {ArrayBuffer | Uint8Array} message
 * @returns {{ heartbeat: boolean, packets: Uint8Array[] }} packets are copies, in message order
 */
export function splitFrame(message) {
  const bytes = bytesOf(message, 'splitFrame');
  if (bytes.byteLength === 0) throw new TickerError({ code: 'frame_short', problem: 'the message has 0 bytes' });
  if (bytes.byteLength === 1) return Object.freeze({ heartbeat: true, packets: Object.freeze([]) });
  const view = viewOf(bytes);
  const count = view.getUint16(0);
  const packets = [];
  let at = 2;
  for (let n = 0; n < count; n++) {
    if (at + 2 > bytes.byteLength) {
      throw new TickerError({ code: 'frame_truncated', problem: `packet ${n + 1} of ${count} has no length field (message is ${bytes.byteLength} bytes)` });
    }
    const length = view.getUint16(at);
    at += 2;
    if (at + length > bytes.byteLength) {
      throw new TickerError({ code: 'frame_truncated', problem: `packet ${n + 1} of ${count} needs ${length} bytes but ${bytes.byteLength - at} remain` });
    }
    // A fresh plain Uint8Array: a Node Buffer's slice() would share the message memory.
    packets.push(new Uint8Array(bytes.subarray(at, at + length)));
    at += length;
  }
  if (at !== bytes.byteLength) {
    throw new TickerError({ code: 'frame_trailing', problem: `${bytes.byteLength - at} bytes follow the ${count} announced packets` });
  }
  return Object.freeze({ heartbeat: false, packets: Object.freeze(packets) });
}

function depthSide(view, start) {
  const side = [];
  for (let i = 0; i < DEPTH_LEVELS; i++) {
    const at = start + i * DEPTH_ENTRY_BYTES;
    // Bytes 10-11 of each entry are padding and are never read.
    side.push(Object.freeze({ quantity: view.getUint32(at), price: view.getUint32(at + 4), orders: view.getUint16(at + 8) }));
  }
  return Object.freeze(side);
}

/**
 * Decode one packet into a frozen object of raw integers (prices in paise, times in epoch seconds).
 * Every packet has token, segment (token & 0xff), mode ('ltp' | 'quote' | 'full') and index (segment 9).
 * @param {Uint8Array | ArrayBuffer} packet
 */
export function parsePacket(packet) {
  const bytes = bytesOf(packet, 'parsePacket');
  const length = bytes.byteLength;
  if (!KNOWN_LENGTHS.includes(length)) {
    throw new TickerError({ code: 'packet_length', problem: `a packet of ${length} bytes is not documented` });
  }
  const view = viewOf(bytes);
  const u32 = (at) => view.getUint32(at);
  const token = u32(0);
  const segment = token & 0xff;
  const index = segment === SEGMENT_CODES.indices;
  const indexLength = length === PACKET_LENGTHS.indexQuote || length === PACKET_LENGTHS.indexFull;
  const tradableLength = length === PACKET_LENGTHS.quote || length === PACKET_LENGTHS.full;
  if ((indexLength && !index) || (tradableLength && index)) {
    throw new TickerError({ code: 'packet_segment_mismatch', problem: `a ${length}-byte packet arrived for token ${token} on segment ${segment}` });
  }
  if (length === PACKET_LENGTHS.ltp) {
    return Object.freeze({ token, segment, mode: 'ltp', index, lastPrice: u32(4) });
  }
  if (indexLength) {
    const out = {
      token, segment, mode: length === PACKET_LENGTHS.indexFull ? 'full' : 'quote', index,
      lastPrice: u32(4), high: u32(8), low: u32(12), open: u32(16), close: u32(20), change: view.getInt32(24),
    };
    if (length === PACKET_LENGTHS.indexFull) out.exchangeTime = u32(28);
    return Object.freeze(out);
  }
  const out = {
    token, segment, mode: length === PACKET_LENGTHS.full ? 'full' : 'quote', index,
    lastPrice: u32(4), lastQuantity: u32(8), averagePrice: u32(12), volume: u32(16), buyQuantity: u32(20), sellQuantity: u32(24),
    open: u32(28), high: u32(32), low: u32(36), close: u32(40),
  };
  if (length === PACKET_LENGTHS.full) {
    out.lastTradeTime = u32(44);
    out.oi = u32(48);
    out.oiDayHigh = u32(52);
    out.oiDayLow = u32(56);
    out.exchangeTime = u32(60);
    out.buy = depthSide(view, BUY_DEPTH_AT);
    out.sell = depthSide(view, SELL_DEPTH_AT);
  }
  return Object.freeze(out);
}
