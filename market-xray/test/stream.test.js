// The read-only Kite WebSocket (adapters/kite/stream.js) against an in-process fake
// socket on a manual clock, and end to end with Node's WebSocket against a fake Kite
// server on 127.0.0.1 (test/_support/fake-kite-ws.js). No real host is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WS_ROOT, STREAM_LIMITS, STREAM_STATES, kiteSocketUrl, backoffDelayMs, createKiteStream } from '../adapters/kite/stream.js';
import { splitFrame, parsePacket } from '../adapters/kite/ticker.js';
import { sessionExpiry } from '../adapters/kite/session.js';
import { fullPacket, frame, TOKEN } from './_support/kite-packets.js';
import { fakeWebSocketClass, fakeClock, startFakeKiteWs } from './_support/fake-kite-ws.js';

const KEY = 'kitekey0abc123';
const ACCESS = 'acc+ess/tok=en9';
const T0 = Date.parse('2026-10-13T10:00:00+05:30');
const EXPIRES = Date.parse('2026-10-14T06:00:00+05:30');
const HEARTBEAT = () => Uint8Array.of(0).buffer;
const tokens = (n) => Array.from({ length: n }, (_, i) => 1 + i * 256);

function setup(over = {}) {
  const WS = fakeWebSocketClass();
  const clock = fakeClock(over.start ?? T0);
  const frames = [];
  const states = [];
  const { start, ...rest } = over;
  const stream = createKiteStream({
    apiKey: KEY, accessToken: ACCESS, tokens: [408065, 408321], sessionExpiresAtMs: EXPIRES, WebSocketImpl: WS, clock,
    onFrame: (bytes, receiveMs) => frames.push({ bytes, receiveMs }), onStatus: (s) => states.push(s.state), ...rest,
  });
  const last = () => WS.instances[WS.instances.length - 1];
  return { WS, clock, stream, frames, states, last };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('STREAM-1 on open only subscribe and full-mode messages are sent, in chunks of at most 500, on an arraybuffer socket', () => {
  const list = tokens(1234);
  const { WS, stream, last } = setup({ tokens: list });
  assert.equal(WS.instances.length, 0, 'nothing connects before start()');
  stream.start();
  const ws = last();
  assert.equal(ws.binaryType, 'arraybuffer', 'binaryType is set right after construction');
  assert.equal(ws.url, `wss://ws.kite.trade?api_key=${encodeURIComponent(KEY)}&access_token=${encodeURIComponent(ACCESS)}`);
  assert.ok(ws.url.includes('acc%2Bess%2Ftok%3Den9'), 'the access token is URL-encoded');
  assert.equal(ws.url, kiteSocketUrl(WS_ROOT, KEY, ACCESS));
  assert.equal(WS_ROOT, 'wss://ws.kite.trade');
  assert.equal(stream.status().state, 'connecting');
  ws.open();
  const sent = ws.sent.map((text) => JSON.parse(text));
  assert.deepEqual(sent.map((m) => m.a), ['subscribe', 'subscribe', 'subscribe', 'mode', 'mode', 'mode']);
  for (const message of sent) assert.deepEqual(Object.keys(message).sort(), ['a', 'v']);
  const subscribed = sent.slice(0, 3).map((m) => m.v);
  assert.deepEqual(subscribed.map((v) => v.length), [500, 500, 234]);
  assert.deepEqual(subscribed.flat(), list);
  const modes = sent.slice(3).map((m) => m.v);
  for (const v of modes) assert.equal(v[0], 'full');
  assert.deepEqual(modes.map((v) => v[1].length), [500, 500, 234]);
  assert.deepEqual(modes.flatMap((v) => v[1]), list);
  assert.equal(stream.status().state, 'open');
  ws.message(HEARTBEAT());
  assert.deepEqual(ws.binaryTypeSeen, ['arraybuffer', 'arraybuffer'], 'arraybuffer before the open event and the first message');
  assert.equal(ws.sent.length, 6, 'a message never triggers a send');
  stream.stop();
  assert.deepEqual(STREAM_STATES, ['idle', 'connecting', 'open', 'waiting', 'stopped', 'failed', 'session_expired']);
  assert.deepEqual(STREAM_LIMITS, { maxTokens: 3000, subscribeChunk: 500, dataTimeoutMs: 5000, checkEveryMs: 1000, connectTimeoutMs: 10000, backoffFirstMs: 2000, backoffMaxMs: 60000, maxAttempts: 300, sessionCheckAfter: 3 });
});

test('STREAM-2 3,001 tokens or 0 tokens throw too_many_instruments', () => {
  const WS = fakeWebSocketClass();
  const make = (list) => createKiteStream({ apiKey: KEY, accessToken: ACCESS, tokens: list, WebSocketImpl: WS, clock: fakeClock(T0) });
  assert.throws(() => make(tokens(3001)), { message: /^too_many_instruments: 3001 instruments/ });
  assert.throws(() => make([]), { message: /^too_many_instruments: 0 instruments/ });
  assert.doesNotThrow(() => make(tokens(3000)));
  assert.throws(() => make([1.5]), TypeError);
  assert.throws(() => make('408065'), TypeError);
  assert.equal(WS.instances.length, 0);
});

test('STREAM-3 heartbeats are counted, binary goes to onFrame with the clock time, and text sets lastError, lastNotice or counts', () => {
  const { stream, clock, frames, last } = setup();
  stream.start();
  const ws = last();
  ws.open();
  clock.advance(250);
  ws.message(HEARTBEAT());
  assert.equal(frames.length, 0, 'a heartbeat is not passed on');
  assert.equal(stream.status().counts.heartbeats, 1);
  assert.equal(stream.status().lastHeartbeatAt, T0 + 250);
  clock.advance(100);
  const bytes = frame([fullPacket({ lastPrice: 68990 })]);
  ws.message(bytes.buffer);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].receiveMs, T0 + 350, 'receive time is the clock time when the message arrived');
  assert.ok(frames[0].bytes instanceof Uint8Array);
  const packet = parsePacket(splitFrame(frames[0].bytes).packets[0]);
  assert.deepEqual([packet.token, packet.lastPrice], [TOKEN, 68990]);
  ws.message(JSON.stringify({ type: 'error', data: `Invalid access token ${ACCESS} for api_key ${KEY}‮` }));
  const { lastError } = stream.status();
  assert.ok(!lastError.includes(ACCESS) && !lastError.includes(KEY), 'neither the token nor the key reaches lastError');
  assert.ok(lastError.includes('***'));
  assert.ok(!lastError.includes('‮'), 'unsafe characters are escaped');
  ws.message(JSON.stringify({ type: 'error', data: 'x'.repeat(500) }));
  assert.ok(stream.status().lastError.length <= 200, 'lastError is capped at 200 characters');
  ws.message(JSON.stringify({ type: 'message', data: 'Market closed for the day' }));
  assert.equal(stream.status().lastNotice, 'Market closed for the day');
  ws.message(JSON.stringify({ type: 'order', data: { order_id: '1', status: 'COMPLETE' } }));
  ws.message('{not json');
  ws.message('[1, 2]');
  const s = stream.status();
  assert.deepEqual(s.counts, { frames: 1, heartbeats: 1, texts: 6, textInvalid: 2, orderPostbacksIgnored: 1, reconnects: 0 });
  assert.equal(frames.length, 1, 'an order postback is ignored');
  assert.equal(s.lastMessageAt, clock.now());
  assert.equal(s.lastBinaryAt, T0 + 350);
  stream.stop();
});

test('STREAM-4 backoff is 2, 4, 8, 16, 32, 60, 60 s; a binary frame resets it; 300 attempts fail; 3 failed opens with a 403 session check end the stream', async () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => backoffDelayMs(n)), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.throws(() => backoffDelayMs(0), TypeError);

  const a = setup();
  a.stream.start();
  const delays = [];
  for (let n = 1; n <= 7; n += 1) {
    const ws = a.last();
    ws.open();
    ws.serverClose(1006);
    const s = a.stream.status();
    assert.equal(s.state, 'waiting');
    assert.equal(s.attempt, n);
    delays.push(s.nextRetryAt - a.clock.now());
    const before = a.WS.instances.length;
    a.clock.advance(delays[n - 1] - 1);
    assert.equal(a.WS.instances.length, before, 'no reconnect before the delay');
    a.clock.advance(1);
    assert.equal(a.WS.instances.length, before + 1);
  }
  assert.deepEqual(delays, [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  const ws = a.last();
  ws.open();
  ws.message(frame([fullPacket()]).buffer);
  assert.equal(a.stream.status().attempt, 0, 'the first binary frame resets the count');
  ws.serverClose(1006);
  assert.equal(a.stream.status().nextRetryAt - a.clock.now(), 2000);
  assert.equal(a.stream.status().counts.reconnects, 7);
  a.stream.stop();

  const b = setup();
  b.stream.start();
  for (let n = 1; n <= 301; n += 1) {
    b.last().fail();
    if (n <= 300) {
      assert.equal(b.stream.status().state, 'waiting');
      b.clock.advance(b.stream.status().nextRetryAt - b.clock.now());
    }
  }
  assert.equal(b.WS.instances.length, 301, 'the first connection and 300 reconnect attempts');
  assert.equal(b.stream.status().state, 'failed');
  b.clock.advance(3600000);
  assert.equal(b.WS.instances.length, 301, 'nothing reconnects after failed');
  assert.equal(b.clock.pending(), 0);

  let checks = 0;
  const c = setup({ checkSession: async () => { checks += 1; return 403; } });
  c.stream.start();
  c.last().open();
  c.last().serverClose(1006);
  c.clock.advance(2000);
  for (let n = 1; n <= 2; n += 1) {
    c.last().fail();
    await flush();
    assert.equal(checks, 0, 'no session check before 3 consecutive failed opens');
    c.clock.advance(c.stream.status().nextRetryAt - c.clock.now());
  }
  c.last().fail();
  await flush();
  assert.equal(checks, 1);
  assert.equal(c.stream.status().state, 'session_expired');
  assert.match(c.stream.status().lastError, /kite:login/);
  const count = c.WS.instances.length;
  c.clock.advance(600000);
  assert.equal(c.WS.instances.length, count, 'no reconnect after session_expired');
  assert.equal(c.clock.pending(), 0);

  let okChecks = 0;
  const d = setup({ checkSession: async () => { okChecks += 1; return { httpStatus: 200 }; } });
  d.stream.start();
  for (let n = 1; n <= 3; n += 1) {
    d.last().fail();
    await flush();
    if (n < 3) d.clock.advance(d.stream.status().nextRetryAt - d.clock.now());
  }
  assert.equal(okChecks, 1);
  assert.equal(d.stream.status().state, 'waiting', 'a session that still works keeps retrying');
  d.stream.stop();
});

test('STREAM-5 more than 5 s without a message closes with 4000 and reconnects; a heartbeat every 4 s keeps the socket open', () => {
  const a = setup();
  a.stream.start();
  const ws = a.last();
  ws.open();
  a.clock.advance(999);
  ws.message(HEARTBEAT());
  a.clock.advance(5000);
  assert.equal(a.clock.now() - (T0 + 999), 5000);
  assert.equal(ws.closedWith, null, '5,000 ms of silence is not yet more than 5 s');
  assert.equal(a.stream.status().state, 'open');
  a.clock.advance(1);
  assert.equal(ws.closedWith, 4000, '5,001 ms of silence closes with 4000');
  const s = a.stream.status();
  assert.equal(s.state, 'waiting');
  assert.equal(s.nextRetryAt, a.clock.now() + 2000);
  a.clock.advance(2000);
  assert.equal(a.WS.instances.length, 2, 'a reconnect follows');
  a.stream.stop();

  const b = setup();
  b.stream.start();
  const kept = b.last();
  kept.open();
  for (let n = 0; n < 10; n += 1) {
    b.clock.advance(4000);
    kept.message(HEARTBEAT());
  }
  assert.equal(kept.closedWith, null);
  assert.equal(b.stream.status().state, 'open');
  assert.equal(b.stream.status().counts.heartbeats, 10);
  assert.equal(b.WS.instances.length, 1);
  b.stream.stop();
});

test('STREAM-6 after the fake server drops the socket, the second connection resubscribes the same tokens in full mode', async () => {
  const fake = await startFakeKiteWs();
  const list = [408065, 408321, 408577];
  const stream = createKiteStream({
    apiKey: KEY, accessToken: ACCESS, tokens: list, sessionExpiresAtMs: Date.now() + 3600000, root: fake.url, WebSocketImpl: WebSocket,
    limits: { ...STREAM_LIMITS, backoffFirstMs: 20 },
  });
  try {
    stream.start();
    await fake.waitFor(() => fake.connections.length === 1 && fake.connections[0].texts.length === 2);
    const first = fake.connections[0];
    fake.connections[0].drop();
    await fake.waitFor(() => fake.connections.length === 2 && fake.connections[1].texts.length === 2);
    const second = fake.connections[1];
    assert.deepEqual(second.texts, first.texts);
    assert.deepEqual(second.texts.map((t) => JSON.parse(t)), [{ a: 'subscribe', v: list }, { a: 'mode', v: ['full', list] }]);
    await fake.waitFor(() => stream.status().state === 'open');
    assert.equal(stream.status().counts.reconnects, 1);
  } finally {
    stream.stop();
    await fake.close();
  }
});

test('STREAM-7 stop() closes with 1000 and leaves no pending timer; status JSON holds neither the key nor the token', () => {
  const a = setup();
  a.stream.start();
  const ws = a.last();
  ws.open();
  ws.message(JSON.stringify({ type: 'error', data: `token ${ACCESS} rejected` }));
  assert.ok(a.clock.pending() > 0, 'the check and expiry timers run while open');
  const stopped = a.stream.stop();
  assert.equal(ws.closedWith, 1000);
  assert.equal(a.clock.pending(), 0);
  assert.equal(stopped.state, 'stopped');
  const text = JSON.stringify(a.stream.status());
  for (const secret of [KEY, ACCESS, encodeURIComponent(ACCESS)]) assert.ok(!text.includes(secret), 'no secret in status');
  ws.message(HEARTBEAT());
  assert.equal(a.stream.status().counts.heartbeats, 0, 'nothing is read after stop');
  a.stream.start();
  assert.equal(a.WS.instances.length, 1, 'start after stop does nothing');
  assert.deepEqual(a.states, ['connecting', 'open', 'stopped']);

  const b = setup();
  b.stream.start();
  b.last().fail();
  assert.equal(b.stream.status().state, 'waiting');
  b.stream.stop();
  assert.equal(b.clock.pending(), 0, 'a pending retry is cleared');
  b.clock.advance(120000);
  assert.equal(b.WS.instances.length, 1);
});

test('STREAM-8 end to end with Node WebSocket and the fake Kite server: heartbeat, text and a full frame arrive', async () => {
  const fake = await startFakeKiteWs();
  const frames = [];
  const stream = createKiteStream({
    apiKey: KEY, accessToken: ACCESS, tokens: [TOKEN], sessionExpiresAtMs: Date.now() + 3600000, root: fake.url, WebSocketImpl: WebSocket,
    onFrame: (bytes, receiveMs) => frames.push({ bytes, receiveMs }),
  });
  try {
    stream.start();
    await fake.waitFor(() => fake.connections.length === 1 && fake.connections[0].texts.length === 2);
    const conn = fake.connections[0];
    assert.deepEqual(conn.query, { api_key: KEY, access_token: ACCESS }, 'the key and token reach Kite intact');
    const before = Date.now();
    conn.send(Uint8Array.of(0));
    conn.send(JSON.stringify({ type: 'message', data: 'hello from kite' }));
    conn.send(frame([fullPacket({ lastPrice: 68990 })]));
    await fake.waitFor(() => frames.length === 1 && stream.status().counts.heartbeats === 1 && stream.status().counts.texts === 1);
    const packet = parsePacket(splitFrame(frames[0].bytes).packets[0]);
    assert.deepEqual([packet.token, packet.lastPrice, packet.mode], [TOKEN, 68990, 'full']);
    assert.ok(frames[0].receiveMs >= before && frames[0].receiveMs <= Date.now());
    assert.equal(stream.status().lastNotice, 'hello from kite');
    assert.equal(stream.status().state, 'open');
  } finally {
    stream.stop();
    await fake.close();
  }
});

test('STREAM-9 at sessionExpiresAtMs (06:00 IST) the state becomes session_expired and no reconnect follows', () => {
  assert.equal(sessionExpiry(Date.parse('2026-10-13T08:00:00+05:30')), EXPIRES, 'a 13 Oct login expires at 06:00 IST on 14 Oct');
  const a = setup({ start: EXPIRES - 10000 });
  a.stream.start();
  const ws = a.last();
  ws.open();
  a.clock.advance(4000);
  ws.message(HEARTBEAT());
  a.clock.advance(4000);
  ws.message(HEARTBEAT());
  a.clock.advance(1999);
  assert.equal(a.stream.status().state, 'open');
  a.clock.advance(1);
  assert.equal(a.clock.now(), EXPIRES);
  assert.equal(a.stream.status().state, 'session_expired');
  assert.equal(ws.closedWith, 1000);
  a.clock.advance(600000);
  assert.equal(a.WS.instances.length, 1, 'no reconnect after expiry');
  assert.equal(a.clock.pending(), 0);

  const b = setup({ start: EXPIRES + 1 });
  b.stream.start();
  assert.equal(b.stream.status().state, 'session_expired', 'an expired session never connects');
  assert.equal(b.WS.instances.length, 0);

  const c = setup({ start: EXPIRES - 1500 });
  c.stream.start();
  c.last().fail();
  assert.equal(c.stream.status().state, 'waiting');
  assert.equal(c.stream.status().nextRetryAt, EXPIRES + 500);
  c.clock.advance(1500);
  assert.equal(c.stream.status().state, 'session_expired', 'expiry also ends a stream that is waiting to reconnect');
  assert.equal(c.WS.instances.length, 1);
});
