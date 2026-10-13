// Kite WebSocket binary parser (adapters/kite/ticker.js) on synthetic packets built
// byte by byte from the documented layout. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitFrame, parsePacket, TickerError, PACKET_LENGTHS, SEGMENT_CODES } from '../adapters/kite/ticker.js';
import { LIVE_CODES } from '../adapters/kite/live-codes.js';
import { fullPacket, ltpPacket, quotePacket, indexPacket, frame, BUY, SELL, TOKEN, FUT_TOKEN, INDEX_TOKEN, istSeconds, DAY } from './_support/kite-packets.js';
import { violations } from './_support/scan.js';
import { withDateGuard } from './_support/date-guard.js';

/** Assert fn throws a TickerError with this code. */
function expectTicker(fn, code, message) {
  assert.throws(fn, (error) => {
    if (!(error instanceof TickerError) || error.code !== code) {
      throw new Error(`${message ?? 'expected TickerError'}: wanted ${code}, got ${error?.code ?? error}: ${error?.message}`);
    }
    return true;
  });
}

const sameBytes = (a, b) => assert.deepEqual([...a], [...b]);

test('TICK-1 frames split into packets; a single byte is a heartbeat; buffers and offset views work', () => {
  const full = fullPacket();
  const ltp = ltpPacket();
  const message = frame([full, ltp]);
  const out = splitFrame(message);
  assert.equal(out.heartbeat, false);
  assert.deepEqual(out.packets.map((p) => p.byteLength), [184, 8]);
  sameBytes(out.packets[0], full);
  sameBytes(out.packets[1], ltp);
  assert.deepEqual(splitFrame(Uint8Array.of(0)), { heartbeat: true, packets: [] });
  assert.deepEqual(splitFrame(new ArrayBuffer(1)), { heartbeat: true, packets: [] });
  // An ArrayBuffer (binaryType 'arraybuffer') parses the same way.
  const fromBuffer = splitFrame(message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength));
  assert.deepEqual(fromBuffer.packets.map((p) => [...p]), out.packets.map((p) => [...p]));
  // A view with a non-zero byteOffset into a larger buffer.
  const big = new Uint8Array(message.byteLength + 7).fill(0xee);
  big.set(message, 3);
  const view = big.subarray(3, 3 + message.byteLength);
  assert.equal(view.byteOffset, 3);
  const fromView = splitFrame(view);
  assert.deepEqual(fromView.packets.map((p) => [...p]), out.packets.map((p) => [...p]));
  assert.equal(parsePacket(fromView.packets[0]).lastPrice, 68980);
  // Packets are copies: later changes to the message do not reach them.
  big.fill(0);
  assert.equal(parsePacket(fromView.packets[0]).lastPrice, 68980);
  // A Node Buffer message also yields plain Uint8Array copies, not views of the message memory.
  const buffer = Buffer.from(message);
  const fromNodeBuffer = splitFrame(buffer);
  assert.ok(fromNodeBuffer.packets.every((p) => Object.getPrototypeOf(p) === Uint8Array.prototype));
  buffer.fill(0);
  assert.equal(parsePacket(fromNodeBuffer.packets[0]).lastPrice, 68980);
  // A subarray packet (non-zero byteOffset) parses correctly too.
  const padded = new Uint8Array(200);
  padded.set(full, 5);
  assert.equal(parsePacket(padded.subarray(5, 5 + 184)).exchangeTime, istSeconds(DAY, '10:44:58'));
  assert.throws(() => splitFrame('abc'), TypeError);
  assert.throws(() => splitFrame([1, 2]), TypeError);
});

test('TICK-2 short, truncated and trailing frames are refused; count 0 gives no packets', () => {
  expectTicker(() => splitFrame(new Uint8Array(0)), 'frame_short');
  const one = frame([ltpPacket()]);
  const countTwo = one.slice();
  new DataView(countTwo.buffer).setUint16(0, 2);
  expectTicker(() => splitFrame(countTwo), 'frame_truncated', 'count 2 with one packet');
  const longLength = one.slice();
  new DataView(longLength.buffer).setUint16(2, 9);
  expectTicker(() => splitFrame(longLength), 'frame_truncated', 'a length past the end');
  expectTicker(() => splitFrame(Uint8Array.of(0, 1, 0)), 'frame_truncated', 'no room for a length field');
  const trailing = new Uint8Array(one.byteLength + 1);
  trailing.set(one);
  expectTicker(() => splitFrame(trailing), 'frame_trailing');
  expectTicker(() => splitFrame(Uint8Array.of(0, 0, 0)), 'frame_trailing', 'count 0 with a byte after it');
  assert.deepEqual(splitFrame(Uint8Array.of(0, 0)), { heartbeat: false, packets: [] });
  // A packet of an undocumented length still splits; parsePacket refuses it.
  const odd = frame([new Uint8Array(100)]);
  assert.equal(splitFrame(odd).packets[0].byteLength, 100);
});

test('TICK-3 a full packet decodes 16 distinct scalars and 10 depth entries; padding is never read', () => {
  const values = {
    token: TOKEN, lastPrice: 68980, lastQuantity: 11, averagePrice: 68953, volume: 1234567, buyQuantity: 456001, sellQuantity: 512302,
    open: 68503, high: 69244, low: 68425, close: 68716, lastTradeTime: istSeconds(DAY, '10:44:57'), oi: 17, oiDayHigh: 19, oiDayLow: 13,
    exchangeTime: istSeconds(DAY, '10:44:58'),
  };
  assert.equal(new Set(Object.values(values)).size, 16, 'the sixteen scalars are distinct');
  const parsed = parsePacket(fullPacket(values));
  for (const [key, value] of Object.entries(values)) assert.equal(parsed[key], value, key);
  assert.deepEqual([parsed.segment, parsed.mode, parsed.index], [1, 'full', false]);
  assert.deepEqual(parsed.buy, BUY);
  assert.deepEqual(parsed.sell, SELL);
  assert.equal(parsed.buy.length + parsed.sell.length, 10);
  const withPadding = parsePacket(fullPacket({ ...values, pad: 0xff }));
  assert.deepEqual(withPadding, parsed);
  assert.deepEqual(Object.keys(parsed).sort(), [...Object.keys(values), 'segment', 'mode', 'index', 'buy', 'sell'].sort());
});

test('TICK-4 values are big-endian unsigned', () => {
  const big = parsePacket(ltpPacket({ token: 0x80000001, lastPrice: 0x80000001 }));
  assert.equal(big.lastPrice, 2147483649);
  assert.equal(big.token, 2147483649);
  assert.equal(big.segment, 1);
  const max = parsePacket(quotePacket({ volume: 0xffffffff }));
  assert.equal(max.volume, 4294967295, 'a uint32 volume above 2^31 stays positive');
  const little = ltpPacket({ lastPrice: 0 });
  new DataView(little.buffer).setUint32(4, 68980, true);
  const parsed = parsePacket(little);
  assert.notEqual(parsed.lastPrice, 68980);
  assert.equal(parsed.lastPrice, 0x74_0d_01_00, 'little-endian bytes read as a different big-endian number');
});

test('TICK-5 ltp, quote and index packets decode their own fields only', () => {
  assert.deepEqual(parsePacket(ltpPacket({ lastPrice: 68980 })), { token: TOKEN, segment: 1, mode: 'ltp', index: false, lastPrice: 68980 });
  const quote = parsePacket(quotePacket());
  assert.deepEqual(quote, {
    token: TOKEN, segment: 1, mode: 'quote', index: false, lastPrice: 68980, lastQuantity: 25, averagePrice: 68953, volume: 1234567,
    buyQuantity: 456000, sellQuantity: 512300, open: 68500, high: 69240, low: 68420, close: 68715,
  });
  for (const key of ['lastTradeTime', 'exchangeTime', 'oi', 'buy', 'sell']) assert.ok(!(key in quote), `a quote packet has no ${key}`);
  const indexQuote = parsePacket(indexPacket());
  assert.deepEqual(indexQuote, {
    token: INDEX_TOKEN, segment: 9, mode: 'quote', index: true, lastPrice: 2512345, high: 2520000, low: 2498010, open: 2500000, close: 2512470, change: -125,
  });
  const indexFull = parsePacket(indexPacket({ full: true, change: 125 }));
  assert.equal(indexFull.mode, 'full');
  assert.equal(indexFull.change, 125);
  assert.equal(indexFull.exchangeTime, istSeconds(DAY, '10:44:58'));
  assert.equal(parsePacket(indexPacket({ change: -125 })).change, -125, 'a negative change round-trips (signed int32)');
  assert.equal(parsePacket(indexPacket({ change: -2147483648 })).change, -2147483648);
  const indexLtp = parsePacket(ltpPacket({ token: INDEX_TOKEN }));
  assert.deepEqual([indexLtp.mode, indexLtp.index, indexLtp.segment], ['ltp', true, 9], 'an 8-byte packet is valid for an index too');
  assert.deepEqual(PACKET_LENGTHS, { ltp: 8, indexQuote: 28, indexFull: 32, quote: 44, full: 184 });
});

test('TICK-6 segments come from the token; undocumented lengths and mismatched segments are refused', () => {
  assert.equal(parsePacket(ltpPacket({ token: 408065 })).segment, SEGMENT_CODES.nse);
  assert.equal(parsePacket(ltpPacket({ token: FUT_TOKEN })).segment, SEGMENT_CODES.nfo);
  assert.equal(parsePacket(ltpPacket({ token: 256265 })).segment, SEGMENT_CODES.indices);
  assert.deepEqual([408065 & 0xff, 12345602 & 0xff, 256265 & 0xff], [1, 2, 9]);
  assert.deepEqual(SEGMENT_CODES, { nse: 1, nfo: 2, cds: 3, bse: 4, bfo: 5, bcd: 6, mcx: 7, mcxsx: 8, indices: 9, nco: 12 });
  for (const length of [0, 1, 7, 9, 27, 31, 43, 100, 183, 185]) expectTicker(() => parsePacket(new Uint8Array(length)), 'packet_length', String(length));
  expectTicker(() => parsePacket(fullPacket({ token: INDEX_TOKEN })), 'packet_segment_mismatch', 'a 184-byte packet on segment 9');
  expectTicker(() => parsePacket(quotePacket({ token: INDEX_TOKEN })), 'packet_segment_mismatch', 'a 44-byte packet on segment 9');
  expectTicker(() => parsePacket(indexPacket({ token: TOKEN })), 'packet_segment_mismatch', 'a 28-byte packet on segment 1');
  expectTicker(() => parsePacket(indexPacket({ token: FUT_TOKEN, full: true })), 'packet_segment_mismatch', 'a 32-byte packet on segment 2');
  assert.equal(parsePacket(fullPacket({ token: FUT_TOKEN })).segment, 2, 'a full NFO packet parses');
  assert.throws(() => parsePacket([1, 2, 3, 4, 5, 6, 7, 8]), TypeError);
});

test('TICK-7 ticker.js is pure: relative imports only, no clock, frozen output', () => {
  const sibling = (spec) => spec.startsWith('./') && spec.endsWith('.js') && !spec.slice(2).includes('/');
  const found = violations(readFileSync(new URL('../adapters/kite/ticker.js', import.meta.url), 'utf8'), 'adapters/kite/ticker.js', { importOk: sibling, importRule: './<sibling>.js' });
  assert.deepEqual(found, [], found.join('\n'));
  const { split, packets } = withDateGuard(() => {
    const out = splitFrame(frame([fullPacket(), quotePacket(), ltpPacket(), indexPacket(), indexPacket({ full: true })]));
    return { split: out, packets: out.packets.map(parsePacket) };
  });
  assert.ok(Object.isFrozen(split) && Object.isFrozen(split.packets));
  assert.ok(Object.isFrozen(splitFrame(Uint8Array.of(1))));
  for (const p of packets) assert.ok(Object.isFrozen(p), p.mode);
  assert.ok(Object.isFrozen(packets[0].buy) && Object.isFrozen(packets[0].sell));
  assert.ok([...packets[0].buy, ...packets[0].sell].every(Object.isFrozen));
  assert.throws(() => { packets[0].lastPrice = 1; }, TypeError);
  const error = (() => { try { splitFrame(new Uint8Array(0)); } catch (e) { return e; } return null; })();
  assert.ok(error instanceof TickerError && error instanceof Error);
  assert.equal(error.name, 'TickerError');
  assert.ok(Object.hasOwn(LIVE_CODES, error.code));
  assert.match(error.message, /^frame_short: /);
  assert.throws(() => new TickerError({ code: 'not_a_code', problem: 'x' }), /Unknown live code not_a_code/);
});
