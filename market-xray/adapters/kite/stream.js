// One read-only Kite WebSocket for the watched equities, in full mode. On open it sends
// only subscribe and mode messages (in chunks of 500 tokens), on every reconnect again.
// A 1-byte message is a heartbeat; other binary messages go to onFrame with the receive
// time read first; text messages carry Kite errors and notices. Five seconds without a
// message closes the socket (code 4000) and reconnects with capped backoff (2 s doubling
// to 60 s, at most 300 attempts); after three failed opens the session is checked, and a
// 403 ends the stream as session_expired, as does the session's 06:00 IST expiry. The
// socket URL carries the key and token, so it is never logged, and neither appears in
// status() or in any error text. Nothing is stored.
import { sanitize } from '../../src/errors.js';

/** Kite's WebSocket endpoint. */
export const WS_ROOT = 'wss://ws.kite.trade';

/** Stream limits and timings (milliseconds). Kite documents 3,000 instruments per connection. */
export const STREAM_LIMITS = Object.freeze({
  maxTokens: 3000, subscribeChunk: 500, dataTimeoutMs: 5000, checkEveryMs: 1000, connectTimeoutMs: 10000,
  backoffFirstMs: 2000, backoffMaxMs: 60000, maxAttempts: 300, sessionCheckAfter: 3,
});

/** Every state status() can report. */
export const STREAM_STATES = Object.freeze(['idle', 'connecting', 'open', 'waiting', 'stopped', 'failed', 'session_expired']);

const TEXT_CAP = 200;
/** The longest delay one timer is given; a later deadline is re-armed in steps. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const SILENCE_CLOSE = 4000;
const NORMAL_CLOSE = 1000;

/**
 * The socket URL. It holds the api key and the access token: never log or display it.
 * @param {string} root
 * @param {string} apiKey
 * @param {string} accessToken
 */
export function kiteSocketUrl(root, apiKey, accessToken) {
  return `${root}?api_key=${encodeURIComponent(apiKey)}&access_token=${encodeURIComponent(accessToken)}`;
}

/**
 * Wait before reconnect attempt n (1, 2, 3 …): min(2,000 × 2^(n−1), 60,000) ms.
 * @param {number} n
 * @param {{ backoffFirstMs: number, backoffMaxMs: number }} [limits]
 */
export function backoffDelayMs(n, limits = STREAM_LIMITS) {
  if (!Number.isSafeInteger(n) || n < 1) throw new TypeError(`backoffDelayMs needs an attempt number of 1 or more (got ${n})`);
  return Math.min(limits.backoffFirstMs * 2 ** (n - 1), limits.backoffMaxMs);
}

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The binary payload of a message as a Uint8Array, or null for a type this stream does not read. */
function bytesOf(data) {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Create the stream. Nothing connects until start().
 * @param {{ apiKey: string, accessToken: string, tokens: number[], sessionExpiresAtMs?: number, root?: string,
 *   WebSocketImpl?: any, clock?: { now: () => number, setTimeout: Function, clearTimeout: Function }, limits?: typeof STREAM_LIMITS,
 *   checkSession?: () => Promise<number | { httpStatus: number }>, onFrame?: (bytes: Uint8Array, receiveMs: number) => void,
 *   onStatus?: (status: object) => void }} options
 *   checkSession resolves to the HTTP status of an authenticated Kite request (403 means the session is gone).
 * @returns {{ start: () => object, stop: () => object, status: () => object }}
 */
export function createKiteStream(options = /** @type {any} */ ({})) {
  const {
    apiKey, accessToken, tokens, sessionExpiresAtMs, root = WS_ROOT, WebSocketImpl = globalThis.WebSocket,
    clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) },
    limits = STREAM_LIMITS, checkSession, onFrame, onStatus,
  } = options;
  if (!Array.isArray(tokens)) throw new TypeError('createKiteStream needs tokens: a list of instrument tokens');
  if (tokens.length === 0 || tokens.length > limits.maxTokens) {
    throw new Error(`too_many_instruments: ${tokens.length} instruments requested; one Kite WebSocket takes 1 to ${limits.maxTokens}`);
  }
  for (const token of tokens) {
    if (!Number.isSafeInteger(token) || token <= 0) throw new TypeError('createKiteStream needs positive integer instrument tokens');
  }
  if (typeof apiKey !== 'string' || apiKey === '' || typeof accessToken !== 'string' || accessToken === '') {
    throw new TypeError('createKiteStream needs the Kite api key and the access token');
  }
  if (typeof WebSocketImpl !== 'function') throw new TypeError('createKiteStream needs a WebSocket implementation (Node 22 has one built in)');
  if (sessionExpiresAtMs !== undefined && !Number.isSafeInteger(sessionExpiresAtMs)) {
    throw new TypeError('sessionExpiresAtMs must be epoch milliseconds');
  }
  const subscribeMessages = [
    ...chunks([...tokens], limits.subscribeChunk).map((chunk) => JSON.stringify({ a: 'subscribe', v: chunk })),
    ...chunks([...tokens], limits.subscribeChunk).map((chunk) => JSON.stringify({ a: 'mode', v: ['full', chunk] })),
  ];

  const st = {
    state: 'idle', since: clock.now(), attempt: 0, nextRetryAt: null, lastMessageAt: null, lastBinaryAt: null, lastHeartbeatAt: null,
    lastError: null, lastNotice: null,
  };
  const counts = { frames: 0, heartbeats: 0, texts: 0, textInvalid: 0, orderPostbacksIgnored: 0, reconnects: 0 };
  const timers = { check: null, connect: null, retry: null, expiry: null };
  let socket = null;
  let ended = false;
  let connections = 0;
  let failedOpens = 0;

  /** Text from Kite or an error, with the key and token replaced by ***, sanitised and capped. */
  const cleanText = (value) => {
    let text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
    text = text.split(apiKey).join('***').split(accessToken).join('***');
    return sanitize(text, TEXT_CAP);
  };

  function status() {
    return {
      state: st.state, since: st.since, attempt: st.attempt, nextRetryAt: st.nextRetryAt, lastMessageAt: st.lastMessageAt,
      lastBinaryAt: st.lastBinaryAt, lastHeartbeatAt: st.lastHeartbeatAt, lastError: st.lastError, lastNotice: st.lastNotice, counts: { ...counts },
    };
  }

  function setState(state) {
    if (st.state === state) return;
    st.state = state;
    st.since = clock.now();
    if (typeof onStatus === 'function') onStatus(status());
  }

  function clearTimer(name) {
    if (timers[name] !== null) clock.clearTimeout(timers[name]);
    timers[name] = null;
  }

  function closeQuietly(ws, code) {
    try { ws.close(code); } catch { /* already closing */ }
  }

  function end(state) {
    if (ended) return;
    ended = true;
    for (const name of Object.keys(timers)) clearTimer(name);
    if (socket !== null) {
      const ws = socket;
      socket = null;
      closeQuietly(ws, NORMAL_CLOSE);
    }
    st.nextRetryAt = null;
    setState(state);
  }

  function armExpiry() {
    if (sessionExpiresAtMs === undefined) return;
    const left = sessionExpiresAtMs - clock.now();
    if (left <= 0) {
      st.lastError = 'the Kite session expired (tokens end at 06:00 IST)';
      end('session_expired');
      return;
    }
    timers.expiry = clock.setTimeout(() => { timers.expiry = null; armExpiry(); }, Math.min(left, MAX_TIMER_MS));
  }

  function runSessionCheck() {
    Promise.resolve()
      .then(() => checkSession())
      .then((result) => {
        const code = typeof result === 'number' ? result : isObject(result) ? result.httpStatus : undefined;
        if (code === 403 && !ended) {
          st.lastError = 'Kite refused the session (HTTP 403): run npm run kite:login';
          end('session_expired');
        }
      }, (error) => {
        if (!ended) st.lastError = cleanText(`session check failed: ${error && error.message ? error.message : 'no answer'}`);
      });
  }

  function afterClose(opened) {
    if (!opened) failedOpens += 1;
    st.attempt += 1;
    if (st.attempt > limits.maxAttempts) {
      end('failed');
      return;
    }
    const delay = backoffDelayMs(st.attempt, limits);
    st.nextRetryAt = clock.now() + delay;
    setState('waiting');
    timers.retry = clock.setTimeout(() => {
      timers.retry = null;
      st.nextRetryAt = null;
      connect();
    }, delay);
    if (!opened && failedOpens % limits.sessionCheckAfter === 0 && typeof checkSession === 'function') runSessionCheck();
  }

  function onText(text) {
    counts.texts += 1;
    let message;
    try { message = JSON.parse(text); } catch {
      counts.textInvalid += 1;
      return;
    }
    if (!isObject(message) || typeof message.type !== 'string') {
      counts.textInvalid += 1;
      return;
    }
    if (message.type === 'error') st.lastError = cleanText(message.data);
    else if (message.type === 'message') st.lastNotice = cleanText(message.data);
    else if (message.type === 'order') counts.orderPostbacksIgnored += 1;
  }

  function onBinary(bytes, receiveMs) {
    if (bytes.byteLength === 1) {
      counts.heartbeats += 1;
      st.lastHeartbeatAt = receiveMs;
      return;
    }
    counts.frames += 1;
    st.lastBinaryAt = receiveMs;
    if (st.attempt !== 0 || failedOpens !== 0) {
      st.attempt = 0;
      failedOpens = 0;
    }
    if (typeof onFrame !== 'function') return;
    try {
      onFrame(bytes, receiveMs);
    } catch (error) {
      st.lastError = cleanText(`the frame handler failed: ${error && error.message ? error.message : 'unknown error'}`);
    }
  }

  function connect() {
    if (ended) return;
    connections += 1;
    if (connections > 1) counts.reconnects += 1;
    setState('connecting');
    let ws;
    try {
      ws = new WebSocketImpl(kiteSocketUrl(root, apiKey, accessToken));
    } catch (error) {
      st.lastError = cleanText(`the WebSocket could not be created: ${error && error.message ? error.message : 'unknown error'}`);
      afterClose(false);
      return;
    }
    ws.binaryType = 'arraybuffer';
    socket = ws;
    let opened = false;
    let openedAt = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimer('connect');
      clearTimer('check');
      if (socket === ws) socket = null;
      if (!ended) afterClose(opened);
    };
    const check = () => {
      timers.check = null;
      if (finished || ended) return;
      const quietSince = Math.max(openedAt, st.lastMessageAt ?? openedAt);
      if (clock.now() - quietSince > limits.dataTimeoutMs) {
        st.lastError = `no message from Kite for more than ${limits.dataTimeoutMs / 1000} s; reconnecting`;
        closeQuietly(ws, SILENCE_CLOSE);
        finish();
        return;
      }
      timers.check = clock.setTimeout(check, limits.checkEveryMs);
    };
    timers.connect = clock.setTimeout(() => {
      timers.connect = null;
      if (opened || finished) return;
      st.lastError = `the WebSocket did not open within ${limits.connectTimeoutMs / 1000} s`;
      closeQuietly(ws, SILENCE_CLOSE);
      finish();
    }, limits.connectTimeoutMs);
    ws.addEventListener('open', () => {
      if (finished || ended) return;
      opened = true;
      openedAt = clock.now();
      failedOpens = 0;
      clearTimer('connect');
      for (const message of subscribeMessages) ws.send(message);
      setState('open');
      timers.check = clock.setTimeout(check, limits.checkEveryMs);
    });
    ws.addEventListener('message', (event) => {
      const receiveMs = clock.now();
      if (finished || ended) return;
      st.lastMessageAt = receiveMs;
      const data = event.data;
      if (typeof data === 'string') {
        onText(data);
        return;
      }
      const bytes = bytesOf(data);
      if (bytes !== null) onBinary(bytes, receiveMs);
    });
    ws.addEventListener('error', () => {
      if (finished || ended) return;
      if (!opened) st.lastError = 'the WebSocket connection failed';
      finish();
    });
    ws.addEventListener('close', (event) => {
      if (finished || ended) return;
      const code = event && Number.isSafeInteger(event.code) ? event.code : null;
      if (code !== null && code !== NORMAL_CLOSE) st.lastError = cleanText(`Kite closed the WebSocket (code ${code})`);
      finish();
    });
  }

  /** Connect (once). Later calls do nothing. Returns status(). */
  function start() {
    if (st.state !== 'idle' || ended) return status();
    armExpiry();
    if (!ended) connect();
    return status();
  }

  /** Close with code 1000 and clear every timer. Returns status(). */
  function stop() {
    end('stopped');
    return status();
  }

  return Object.freeze({ start, stop, status });
}
