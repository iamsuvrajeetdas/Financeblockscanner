// Test doubles for the Kite WebSocket (STREAM, LIVE and SERVE tests). Nothing here
// reaches a real host:
// - startFakeKiteWs(): a WebSocket server on 127.0.0.1 and an ephemeral port, built on
//   node:http's upgrade event with RFC 6455 framing written by hand. It records each
//   connection's URL and text messages, sends text and binary frames, and can drop a
//   socket without a close frame.
// - fakeWebSocketClass(): an in-process WebSocket class whose tests drive open, message,
//   error and close events by hand.
// - fakeClock(): now, setTimeout and clearTimeout on a manual clock, plus a counter of
//   pending timers.
// - liveListRows() and liveUniverse(): the synthetic lists of _support/kite-lists.js with
//   instrument tokens whose low byte is the Kite segment (1 for NSE, 2 for NFO), so
//   WebSocket packets can name them, and the sealed three-stock universe built from them.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { NSE_ROWS, NFO_ROWS, withRow, dayOf } from './kite-lists.js';
import { buildMaster } from '../../adapters/kite/master.js';
import { buildUniverse, universeInstruments } from '../../adapters/kite/universe.js';
import { sealUniverse } from '../../adapters/kite/files.js';

/** Synthetic equity tokens on segment 1 (NSE): token & 0xff === 1. */
export const LIVE_TOKENS = Object.freeze({ 'SYN&CO': 408321, 'SYN-AUTO': 408577, SYNA: 408065, 'SYNA-BE': 408833 });
/** The first synthetic NFO token (segment 2); the others follow in steps of 256. */
export const FIRST_NFO_TOKEN = 12345602;

/** The kite-lists rows with segment-correct instrument tokens. */
export function liveListRows() {
  let nse = NSE_ROWS;
  for (const [symbol, token] of Object.entries(LIVE_TOKENS)) nse = withRow(nse, symbol, { instrument_token: String(token) });
  let nfo = NFO_ROWS;
  NFO_ROWS.forEach((row, k) => { nfo = withRow(nfo, row.tradingsymbol, { instrument_token: String(FIRST_NFO_TOKEN + 256 * k) }); });
  return { nse, nfo };
}

/**
 * The sealed synthetic universe of `date` (members SYN&CO, SYN-AUTO and SYNA, ticks 0.10,
 * 1 and 0.05, near-month lots 300, 75 and 700) and its Instruments, from lists fetched
 * at 09:01 IST that day.
 * @param {string} date YYYY-MM-DD
 */
export function liveUniverse(date) {
  const { nse, nfo } = liveListRows();
  const day = dayOf({ date, nse, nfo, retrievedAt: `${date}T09:01:00+05:30` });
  const universe = sealUniverse(buildUniverse(day, { builtAt: `${date}T09:02:00+05:30` }));
  const instruments = universeInstruments(universe, buildMaster([day]), `${date}T09:03:00+05:30`);
  return { universe, instruments };
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OPCODES = Object.freeze({ continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa });

/** One unmasked server frame. */
export function serverFrame(opcode, payload) {
  const body = Buffer.from(payload);
  let header;
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length]);
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([header, body]);
}

/** Parse client frames from `buffer`; returns { frames, rest } with unmasked payloads. */
function readFrames(buffer) {
  const frames = [];
  let at = 0;
  for (;;) {
    if (buffer.length - at < 2) break;
    const b0 = buffer[at];
    const b1 = buffer[at + 1];
    let length = b1 & 0x7f;
    let offset = at + 2;
    if (length === 126) {
      if (buffer.length - offset < 2) break;
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buffer.length - offset < 8) break;
      length = Number(buffer.readBigUInt64BE(offset));
      offset += 8;
    }
    const masked = (b1 & 0x80) !== 0;
    const maskAt = offset;
    if (masked) offset += 4;
    if (buffer.length - offset < length) break;
    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    if (masked) for (let i = 0; i < payload.length; i += 1) payload[i] ^= buffer[maskAt + (i % 4)];
    frames.push({ fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload });
    at = offset + length;
  }
  return { frames, rest: buffer.subarray(at) };
}

/**
 * Start a fake Kite WebSocket server on 127.0.0.1.
 * @returns {Promise<{ url: string, port: number, connections: object[], waitFor: (test: () => boolean, ms?: number) => Promise<void>,
 *   close: () => Promise<void> }>} each connection has { url, query, texts, send(data), drop(), closeWith(code), closed }
 */
export async function startFakeKiteWs() {
  const connections = [];
  const sockets = new Set();
  const server = createServer((req, res) => { res.writeHead(426).end(); });
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    const url = new URL(req.url, 'http://127.0.0.1');
    const conn = {
      url: req.url,
      query: Object.fromEntries(url.searchParams),
      texts: [],
      closed: false,
      send(data) {
        if (conn.closed) return;
        socket.write(typeof data === 'string' ? serverFrame(OPCODES.text, Buffer.from(data, 'utf8')) : serverFrame(OPCODES.binary, Buffer.from(data)));
      },
      /** Destroy the TCP socket without a close frame (the client sees code 1006). */
      drop() {
        conn.closed = true;
        socket.destroy();
      },
      closeWith(code) {
        const body = Buffer.alloc(2);
        body.writeUInt16BE(code, 0);
        socket.write(serverFrame(OPCODES.close, body));
        conn.closed = true;
        socket.end();
      },
    };
    connections.push(conn);
    let pending = Buffer.alloc(0);
    let parts = [];
    socket.on('data', (chunk) => {
      const { frames, rest } = readFrames(Buffer.concat([pending, chunk]));
      pending = Buffer.from(rest);
      for (const frame of frames) {
        if (frame.opcode === OPCODES.close) {
          if (!conn.closed) {
            conn.closed = true;
            socket.write(serverFrame(OPCODES.close, frame.payload.subarray(0, 2)));
            socket.end();
          }
          continue;
        }
        if (frame.opcode === OPCODES.ping) { socket.write(serverFrame(OPCODES.pong, frame.payload)); continue; }
        if (frame.opcode === OPCODES.pong) continue;
        parts.push(frame.payload);
        if (!frame.fin) continue;
        const whole = Buffer.concat(parts);
        parts = [];
        conn.texts.push(whole.toString('utf8'));
      }
    });
    socket.on('end', () => { conn.closed = true; });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    url: `ws://127.0.0.1:${port}`,
    port,
    connections,
    /** Poll `test` every 5 ms until it is true; throws after `ms`. */
    async waitFor(test, ms = 3000) {
      const started = Date.now();
      while (!test()) {
        if (Date.now() - started > ms) throw new Error('fake Kite WebSocket: condition not met in time');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * A WebSocket class driven by hand. Every constructed socket is in `Fake.instances`.
 * Tests call open(), message(data), fail() and serverClose(code); close(code) records the
 * code the stream used and emits nothing.
 */
export function fakeWebSocketClass() {
  class FakeWebSocket {
    static instances = [];

    constructor(url) {
      this.url = url;
      this.sent = [];
      this.listeners = new Map();
      this.binaryType = 'blob';
      this.readyState = 0;
      this.closedWith = null;
      this.binaryTypeSeen = [];
      FakeWebSocket.instances.push(this);
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    emit(type, event) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }

    send(data) {
      if (this.readyState !== 1) throw new Error('fake WebSocket: send before open');
      this.sent.push(data);
    }

    close(code) {
      this.closedWith = code ?? null;
      this.readyState = 3;
    }

    open() {
      this.binaryTypeSeen.push(this.binaryType);
      this.readyState = 1;
      this.emit('open', {});
    }

    message(data) {
      this.binaryTypeSeen.push(this.binaryType);
      this.emit('message', { data });
    }

    fail() {
      this.readyState = 3;
      this.emit('error', {});
      this.emit('close', { code: 1006 });
    }

    serverClose(code = 1006) {
      this.readyState = 3;
      this.emit('close', { code });
    }
  }
  return FakeWebSocket;
}

/**
 * A manual clock: now(), setTimeout, clearTimeout, advance(ms) and pending(). Timers due at
 * the same instant run in the order they were set; a timer set while advancing runs in
 * the same advance when it falls due.
 * @param {number} start epoch milliseconds
 */
export function fakeClock(start) {
  let now = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      seq += 1;
      timers.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn, seq });
      return seq;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    /** Move time forward, running due timers in order. */
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const t of timers.values()) if (t.at <= target && (next === null || t.at < next.at || (t.at === next.at && t.seq < next.seq))) next = t;
        if (next === null) break;
        timers.delete(next.seq);
        now = next.at;
        next.fn();
      }
      now = target;
    },
    pending: () => timers.size,
  };
}
