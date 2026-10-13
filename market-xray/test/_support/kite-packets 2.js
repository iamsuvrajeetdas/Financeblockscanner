// Synthetic Kite WebSocket packets and REST /quote entries, built byte by byte from the
// documented layout (big-endian, prices in paise, times in epoch seconds). Values are
// made up for tests; real 12 Oct 2026 values are never used. Each builder returns a
// fresh object.

/** Epoch seconds of an IST wall-clock time, e.g. istSeconds('2026-10-13', '10:44:58'). */
export function istSeconds(date, hms) {
  return Date.parse(`${date}T${hms}+05:30`) / 1000;
}

export const DAY = '2026-10-13';
export const TOKEN = 408065; // segment 1 (NSE)
export const FUT_TOKEN = 12345602; // segment 2 (NFO)
export const INDEX_TOKEN = 256265; // segment 9 (indices)

/** Five synthetic buy levels on the ₹0.05 grid, best first (paise). */
export const BUY = Object.freeze([
  { quantity: 2400, price: 68975, orders: 3 },
  { quantity: 24000, price: 68640, orders: 12 },
  { quantity: 1500, price: 68600, orders: 2 },
  { quantity: 800, price: 68590, orders: 1 },
  { quantity: 300, price: 68500, orders: 1 },
]);

/** Five synthetic sell levels on the ₹0.05 grid, best first (paise). */
export const SELL = Object.freeze([
  { quantity: 1800, price: 68985, orders: 4 },
  { quantity: 9000, price: 69000, orders: 9 },
  { quantity: 700, price: 69010, orders: 2 },
  { quantity: 650, price: 69050, orders: 1 },
  { quantity: 100, price: 69100, orders: 1 },
]);

/** An empty depth level, as Kite sends it. */
export const EMPTY = Object.freeze({ quantity: 0, price: 0, orders: 0 });

function writer(length, fill = 0) {
  const bytes = new Uint8Array(length).fill(fill);
  const view = new DataView(bytes.buffer);
  return { bytes, u32: (at, v) => view.setUint32(at, v), i32: (at, v) => view.setInt32(at, v), u16: (at, v) => view.setUint16(at, v) };
}

/** Pad a side to five levels with empty ones. */
const fiveLevels = (levels) => [...levels, ...Array(5).fill(EMPTY)].slice(0, 5);

/**
 * A 184-byte full-mode packet. `pad` fills the two padding bytes after each depth entry
 * (and nothing else), so a test can prove padding is never read.
 */
export function fullPacket(over = {}) {
  const p = {
    token: TOKEN, lastPrice: 68980, lastQuantity: 25, averagePrice: 68953, volume: 1234567, buyQuantity: 456000, sellQuantity: 512300,
    open: 68500, high: 69240, low: 68420, close: 68715, lastTradeTime: istSeconds(DAY, '10:44:58'), oi: 0, oiDayHigh: 0, oiDayLow: 0,
    exchangeTime: istSeconds(DAY, '10:44:58'), buy: BUY, sell: SELL, pad: 0, ...over,
  };
  const w = writer(184);
  const fields = ['token', 'lastPrice', 'lastQuantity', 'averagePrice', 'volume', 'buyQuantity', 'sellQuantity', 'open', 'high', 'low', 'close',
    'lastTradeTime', 'oi', 'oiDayHigh', 'oiDayLow', 'exchangeTime'];
  fields.forEach((name, i) => w.u32(i * 4, p[name]));
  for (const [start, levels] of [[64, fiveLevels(p.buy)], [124, fiveLevels(p.sell)]]) {
    levels.forEach((level, i) => {
      const at = start + i * 12;
      w.u32(at, level.quantity);
      w.u32(at + 4, level.price);
      w.u16(at + 8, level.orders);
      w.bytes[at + 10] = p.pad;
      w.bytes[at + 11] = p.pad;
    });
  }
  return w.bytes;
}

/** An 8-byte LTP packet. */
export function ltpPacket(over = {}) {
  const p = { token: TOKEN, lastPrice: 68980, ...over };
  const w = writer(8);
  w.u32(0, p.token);
  w.u32(4, p.lastPrice);
  return w.bytes;
}

/** A 44-byte quote-mode packet. */
export function quotePacket(over = {}) {
  const p = {
    token: TOKEN, lastPrice: 68980, lastQuantity: 25, averagePrice: 68953, volume: 1234567, buyQuantity: 456000, sellQuantity: 512300,
    open: 68500, high: 69240, low: 68420, close: 68715, ...over,
  };
  const w = writer(44);
  ['token', 'lastPrice', 'lastQuantity', 'averagePrice', 'volume', 'buyQuantity', 'sellQuantity', 'open', 'high', 'low', 'close']
    .forEach((name, i) => w.u32(i * 4, p[name]));
  return w.bytes;
}

/** A 28-byte index quote packet, or 32 bytes with `full: true` (adds the exchange time). */
export function indexPacket(over = {}) {
  const p = { token: INDEX_TOKEN, lastPrice: 2512345, high: 2520000, low: 2498010, open: 2500000, close: 2512470, change: -125,
    exchangeTime: istSeconds(DAY, '10:44:58'), full: false, ...over };
  const w = writer(p.full ? 32 : 28);
  ['token', 'lastPrice', 'high', 'low', 'open', 'close'].forEach((name, i) => w.u32(i * 4, p[name]));
  w.i32(24, p.change);
  if (p.full) w.u32(28, p.exchangeTime);
  return w.bytes;
}

/** A binary message: a 2-byte count, then each packet as a 2-byte length and its bytes. */
export function frame(packets) {
  const total = 2 + packets.reduce((sum, p) => sum + 2 + p.byteLength, 0);
  const w = writer(total);
  w.u16(0, packets.length);
  let at = 2;
  for (const p of packets) {
    w.u16(at, p.byteLength);
    w.bytes.set(p, at + 2);
    at += 2 + p.byteLength;
  }
  return w.bytes;
}

const restLevel = (level) => ({ price: level.price / 100, quantity: level.quantity, orders: level.orders });

/**
 * A REST /quote entry (the shape of one value of the response's data object) with
 * synthetic values. Depth defaults to BUY and SELL in rupee floats.
 */
export function restEntry(over = {}) {
  return {
    instrument_token: TOKEN, timestamp: `${DAY} 10:44:58`, last_trade_time: `${DAY} 10:44:57`, last_price: 689.8, last_quantity: 25,
    buy_quantity: 456000, sell_quantity: 512300, volume: 1234567, average_price: 689.537, oi: 0, oi_day_high: 0, oi_day_low: 0,
    net_change: 0, lower_circuit_limit: 620.85, upper_circuit_limit: 758.75, low_limit_price_protection: 0, high_limit_price_protection: 0,
    reference_limit_price: 0, indicative_close_price: 0, total_imbalance_qty: 0,
    ohlc: { open: 685, high: 692.4, low: 684.2, close: 687.15 },
    depth: { buy: BUY.map(restLevel), sell: SELL.map(restLevel) },
    ...over,
  };
}

/** The after-hours shape: no bids, one ask, then four zero levels on the ask side. */
export function restAfterHours(over = {}) {
  return restEntry({
    timestamp: `${DAY} 17:32:44`, last_trade_time: `${DAY} 15:59:41`, last_price: 690.15,
    depth: { buy: Array(5).fill(EMPTY).map((l) => ({ ...l })), sell: [{ price: 690.15, quantity: 75, orders: 1 }, ...Array(4).fill(EMPTY).map((l) => ({ ...l }))] },
    ...over,
  });
}

/** A REST /quote entry for a near-month stock future: volume and OI in underlying shares. */
export function restFuturesEntry(over = {}) {
  return restEntry({
    instrument_token: FUT_TOKEN, timestamp: `${DAY} 16:53:09`, last_trade_time: `${DAY} 15:29:58`, last_price: 692.3,
    volume: 31500, oi: 210000, oi_day_high: 214200, oi_day_low: 205800, average_price: 691.27,
    ...over,
  });
}
