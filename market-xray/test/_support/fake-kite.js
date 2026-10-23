// A fake Kite API for the JOBS tests: GET /instruments/historical/<token>/day and
// GET /quote/ohlc over synthetic candles, with injectable faults (429, 403
// TokenException or PermissionException, 400 InputException, 5xx, a network error,
// a malformed body), bad candles and restatements. It records every request. Also
// the synthetic world the jobs read: a four-stock universe, its candles, a private
// settings folder with a synthetic Kite session and the storage acknowledgement.
// Every symbol, token, key and price here is invented; nothing reaches a network.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { testTempDir } from './no-network.js';
import { NSE_ROWS, NFO_ROWS, dayOf } from './kite-lists.js';
import { plantedTable, weekdaySessions } from './history-builders.js';
import { buildUniverse } from '../../adapters/kite/universe.js';
import { sealUniverse, writeUniverseSnapshot } from '../../adapters/kite/files.js';
import { saveSession } from '../../adapters/kite/session.js';
import { sessionFile } from '../../adapters/kite/config.js';
import { writeEnvValues } from '../../adapters/secrets/env-file.js';
import { caveatHash } from '../../adapters/storage/ack.js';

export const KITE_ROOT = 'https://api.kite.trade';

/** The four synthetic members, in symbol order, with their equity tokens. */
export const MEMBERS = Object.freeze([
  Object.freeze({ symbol: 'SYN&CO', token: 900002 }),
  Object.freeze({ symbol: 'SYN-AUTO', token: 900003 }),
  Object.freeze({ symbol: 'SYNA', token: 900001 }),
  Object.freeze({ symbol: 'SYNM', token: 900006 }),
]);
export const tokenOf = (symbol) => MEMBERS.find((m) => m.symbol === symbol).token;

const EXTRA_EQ = Object.freeze({
  instrument_token: '900006', exchange_token: '3006', tradingsymbol: 'SYNM', name: 'SYNM METALS (SYNTHETIC)', last_price: '0', expiry: '', strike: '0',
  tick_size: '0.05', lot_size: '1', instrument_type: 'EQ', segment: 'NSE', exchange: 'NSE',
});
const EXTRA_FUT = Object.freeze({
  instrument_token: '800020', exchange_token: '4020', tradingsymbol: 'SYNM26OCTFUT', name: 'SYNM', last_price: '0', expiry: '2026-10-27', strike: '0',
  tick_size: '0.05', lot_size: '700', instrument_type: 'FUT', segment: 'NFO-FUT', exchange: 'NFO',
});

/** The symbol of extra synthetic member i: SYNZAA, SYNZAB, … */
export const extraSymbol = (i) => `SYNZ${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`;

/** List rows of `n` extra synthetic members, each an equity (token 910000 + i) with its October future. */
function extraRows(n) {
  const nse = [];
  const nfo = [];
  for (let i = 0; i < n; i += 1) {
    const symbol = extraSymbol(i);
    nse.push(Object.freeze({ ...EXTRA_EQ, instrument_token: String(910000 + i), exchange_token: String(5000 + i), tradingsymbol: symbol, name: `${symbol} (SYNTHETIC)` }));
    nfo.push(Object.freeze({ ...EXTRA_FUT, instrument_token: String(810000 + i), exchange_token: String(6000 + i), tradingsymbol: `${symbol}26OCTFUT`, name: symbol }));
  }
  return { nse, nfo };
}

/** The sealed synthetic universe of a date: SYN&CO, SYN-AUTO, SYNA and SYNM, plus `extra` members SYNZAA, … when asked, less the stocks `without` futures (dropped from F&O). */
export function syntheticUniverse(date = '2026-10-12', { extra = 0, without = [] } = {}) {
  const more = extraRows(extra);
  const day = dayOf({ date, nse: [...NSE_ROWS, EXTRA_EQ, ...more.nse], nfo: [...NFO_ROWS, EXTRA_FUT, ...more.nfo].filter((r) => !without.includes(r.name)) });
  return sealUniverse(buildUniverse(day, { builtAt: `${date}T20:20:00+05:30` }));
}

/** Kite-style day candles from rows of decimal text: [time, open, high, low, close, volume] with floats. */
export function candlesFrom(rows) {
  return rows.map((r) => [`${r.date}T00:00:00+0530`, Number(r.open), Number(r.high), Number(r.low), Number(r.close), r.volume]);
}

/** Every weekday from 2023-09-01 to 2026-10-13: the synthetic trading days (no holidays). */
export const SESSIONS = Object.freeze(weekdaySessions('2023-09-01', '2026-10-13'));

/**
 * Synthetic rows for member k, with a high-volume +2.5% session planted on the last
 * session and every 37 before it, so comparisons have matured episodes. SYNA closes at
 * 900.35 on 09 Oct and 886 on 12 Oct 2026.
 */
export function memberRows(k, sessions = SESSIONS) {
  const planted = [];
  for (let back = 0; back < sessions.length - 60; back += 37) planted.push([back, 250, 320]);
  const rows = plantedTable(101 + k, sessions.length, planted, { sessions: [...sessions], startPaise: 90000 + 2000 * k });
  if (MEMBERS[k].symbol === 'SYNA') {
    return rows.map((r) => {
      if (r.date === '2026-10-09') return { ...r, open: '899.00', high: '905.00', low: '895.10', close: '900.35' };
      if (r.date === '2026-10-12') return { ...r, open: '901.00', high: '902.00', low: '880.00', close: '886.00' };
      return r;
    });
  }
  return rows;
}

/** Candles of every member keyed by token. */
export function memberCandles(sessions = SESSIONS) {
  return Object.fromEntries(MEMBERS.map((m, k) => [String(m.token), candlesFrom(memberRows(k, sessions))]));
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const kiteError = (status, errorType, message) => json(status, { status: 'error', message, data: null, error_type: errorType });

/**
 * A fake fetch for the Kite API.
 * @param {{ candles?: Record<string, any[][]>, minutes?: Record<string, any[][]>, ohlc?: Record<string, number | null>, through?: string | null,
 *   now?: () => number }} [options]
 *   candles (day) and minutes (one-minute) by token; ohlc closes by 'NSE:<symbol>'; through: the last day-candle date Kite has
 */
export function makeFakeKite({ candles = {}, minutes = {}, ohlc = {}, through = null, now = () => 0 } = {}) {
  const series = new Map(Object.entries(candles).map(([token, list]) => [String(token), list.map((c) => [...c])]));
  const closes = new Map(Object.entries(ohlc));
  const faults = [];
  const requests = [];
  const state = { through, overreach: false };

  function takeFault(kind, token) {
    const i = faults.findIndex((f) => f.kind === kind && f.times > 0 && (f.token === undefined || f.token === token));
    if (i < 0) return null;
    faults[i].times -= 1;
    return faults[i];
  }

  function answer(fault) {
    if (fault.network) throw new TypeError('fetch failed (synthetic network error)');
    if (fault.body !== undefined) return new Response(typeof fault.body === 'string' ? fault.body : JSON.stringify(fault.body), { status: fault.status ?? 200 });
    const type = fault.errorType ?? (fault.status === 429 ? 'NetworkException' : fault.status >= 500 ? 'GeneralException' : 'InputException');
    return kiteError(fault.status, type, fault.message ?? `synthetic ${fault.status} ${type}`);
  }

  async function fetch(url, init = {}) {
    const text = String(url);
    const u = new URL(text);
    const headers = /** @type {Record<string, string>} */ (init.headers ?? {});
    requests.push(Object.freeze({
      url: text, path: u.pathname, method: init.method ?? 'GET', at: now(),
      authorized: typeof headers.Authorization === 'string' && headers.Authorization.startsWith('token '), kiteVersion: headers['X-Kite-Version'] ?? null,
    }));
    if (u.origin !== KITE_ROOT) return kiteError(404, 'GeneralException', 'unknown host');
    const hist = /^\/instruments\/historical\/([0-9]+)\/day$/.exec(u.pathname);
    if (hist) {
      const token = hist[1];
      const fault = takeFault('historical', token);
      if (fault) return answer(fault);
      const from = String(u.searchParams.get('from') ?? '').slice(0, 10);
      const to = String(u.searchParams.get('to') ?? '').slice(0, 10);
      const list = (series.get(token) ?? []).filter((c) => {
        const day = String(c[0]).slice(0, 10);
        return day >= from && (day <= to || state.overreach) && (state.through === null || day <= state.through);
      });
      return json(200, { status: 'success', data: { candles: list } });
    }
    const minute = /^\/instruments\/historical\/([0-9]+)\/minute$/.exec(u.pathname);
    if (minute) {
      const fault = takeFault('historical', minute[1]);
      if (fault) return answer(fault);
      // Query times read 'YYYY-MM-DD HH:MM:SS'; candle times 'YYYY-MM-DDTHH:MM:SS+0530'.
      const at = (text) => String(text ?? '').replace(' ', 'T').slice(0, 16);
      const list = (minutes[minute[1]] ?? []).filter((c) => at(c[0]) >= at(u.searchParams.get('from')) && at(c[0]) <= at(u.searchParams.get('to')));
      return json(200, { status: 'success', data: { candles: list } });
    }
    if (u.pathname === '/quote/ohlc') {
      const fault = takeFault('ohlc', undefined);
      if (fault) return answer(fault);
      const data = {};
      for (const key of u.searchParams.getAll('i')) {
        if (!closes.has(key)) continue;
        const close = closes.get(key);
        data[key] = { instrument_token: 0, last_price: close, ohlc: close === null ? {} : { open: close, high: close, low: close, close } };
      }
      return json(200, { status: 'success', data });
    }
    return kiteError(404, 'GeneralException', 'route not found');
  }

  const candleIndex = (token, date) => (series.get(String(token)) ?? []).findIndex((c) => String(c[0]).startsWith(date));

  return {
    fetch,
    requests,
    /** Every requested URL. */
    urls: () => requests.map((r) => r.url),
    /** Requests for day candles, optionally of one token. */
    historical: (token) => requests.filter((r) => r.path.startsWith('/instruments/historical/') && (token === undefined || r.path.includes(`/${token}/`))),
    ohlcRequests: () => requests.filter((r) => r.path === '/quote/ohlc'),
    /** Answer the next `times` requests of a kind ('historical' or 'ohlc'), optionally for one token, with a fault. */
    fail({ kind = 'historical', token, times = 1, ...fault }) {
      faults.push({ kind, token: token === undefined ? undefined : String(token), times, ...fault });
    },
    setThrough(date) { state.through = date; },
    /** When true, day-candle answers ignore `to` and run through the latest candle, as a misbehaving source might. */
    setOverreach(value) { state.overreach = value; },
    setOhlc(key, close) { closes.set(key, close); },
    /** Replace (or add) the candle of one date; candles stay in date order. */
    setCandle(token, date, candle) {
      const list = series.get(String(token)) ?? [];
      const i = candleIndex(token, date);
      if (i >= 0) list[i] = candle; else list.push(candle);
      list.sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
      series.set(String(token), list);
    },
    removeCandle(token, date) {
      const i = candleIndex(token, date);
      if (i >= 0) series.get(String(token)).splice(i, 1);
    },
    candleOf(token, date) {
      const i = candleIndex(token, date);
      return i >= 0 ? [...series.get(String(token))[i]] : null;
    },
    /** A split-like restatement: prices halved and volume doubled for every candle dated before `before`. */
    restate(token, before) {
      series.set(String(token), (series.get(String(token)) ?? []).map((c) => (String(c[0]).slice(0, 10) < before ? [c[0], c[1] / 2, c[2] / 2, c[3] / 2, c[4] / 2, c[5] * 2] : c)));
    },
  };
}

/** A settable clock: now() returns epoch ms; sleep(ms) advances it and records the wait. */
export function makeClock(isoText) {
  let ms = Date.parse(isoText);
  const sleeps = [];
  return {
    now: () => ms,
    set: (text) => { ms = Date.parse(text); },
    advance: (delta) => { ms += delta; },
    sleeps,
    sleep: async (delta) => { sleeps.push(delta); ms += delta; },
  };
}

/** Deterministic run ids: 00000000-0000-4000-8000-<12 digits>. */
export function makeUuids(prefix = 0) {
  let n = prefix;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  };
}

/**
 * A private settings folder, a universe folder and a store folder for one test: a
 * synthetic Kite key and session (valid until 2026-10-20 06:00 IST), the storage
 * acknowledgement unless ack is false, and the sealed synthetic universe of
 * universeDate (with extraMembers more stocks) unless it is null.
 */
export function makeJobEnv({ ack = true, universeDate = '2026-10-12', session = true, extraMembers = 0 } = {}) {
  const root = testTempDir('jobs-');
  const configDir = join(root, 'config');
  const universeDir = join(root, 'universe');
  const storeDir = join(root, 'store');
  mkdirSync(configDir, { mode: 0o700 });
  const env = { MARKET_XRAY_CONFIG_DIR: configDir, MX_STORE_DIR: storeDir, KITE_API_KEY: 'synthkey0001' };
  if (session) {
    saveSession(sessionFile(env), { userId: 'SY0001', userName: 'Synthetic User', accessToken: 'synthaccesstoken0001',
      loginTime: '2026-10-12T09:00:00.000Z', expiresAt: '2026-10-20T00:30:00.000Z' });
  }
  if (ack) writeEnvValues('storage', { MX_KITE_STORAGE_ACK: `2026-10-12 ${caveatHash()}`, MX_SUPABASE_REGION: '-' }, env);
  if (universeDate !== null) writeUniverseSnapshot(syntheticUniverse(universeDate, { extra: extraMembers }), universeDir);
  return { root, env, configDir, universeDir, storeDir };
}

/** A store wrapper that records the writing calls (bars, runs, leases, log, results, universe and prune). */
export function spyStore(store) {
  const calls = [];
  const wrap = (name) => async (input, ...rest) => {
    calls.push({ name, input });
    return store[name](input, ...rest);
  };
  const spy = { ...store };
  for (const name of ['appendBars', 'replaceSeries', 'markBars', 'beginRun', 'renewLease', 'finishRun', 'prune', 'putResult', 'putUniverseSnapshot', 'putFetchLog']) spy[name] = wrap(name);
  return {
    store: Object.freeze(spy),
    calls,
    /** Bar rows written or marked: appended and replaced rows, plus markBars updates. */
    barWrites: () => calls.reduce((n, c) => n + (c.name === 'appendBars' || c.name === 'replaceSeries' ? c.input.bars.length : c.name === 'markBars' ? c.input.updates.length : 0), 0),
  };
}
