import './_support/no-network.js';
// adapters/notify.js: the morning card, Telegram and the watchdog ping (design steps 8–9, Q5). Fake fetch only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CARD_CHARS, TELEGRAM_API, cardText, deliverMorning, percentText, pingMonitor, sendTelegram } from '../adapters/notify.js';
import { isAdapterError } from '../adapters/errors.js';

const TOKEN = '123456:AbC-dEf_ghIJklmnOPQ';
const CHAT = '987654321';
const PING = 'https://hc-ping.com/1f2e3d4c-0000-4000-8000-123456789abc';

const call = (rank, symbol, zoneLow, zoneHigh, close) => ({ rank, symbol, zoneLow, zoneHigh, close });
const BUY = [call(1, 'APLAPOLLO', '1539.5', '1603.8', '1575.00'), call(2, 'ICICIGI', '1677.3', '1736.0', '1700.00'), call(3, 'BLUESTARCO', '1621.8', '1764.0', '1760.00'),
  call(4, 'INDUSINDBK', '906.00', '1003.00', '926.00'), call(5, 'SRF', '2569.5', '2621.7', '2630.00')];
const SELL = [call(1, 'KAYNES', '2809.0', '2975.0', '2940.00'), call(2, 'SBICARD', '565.80', '591.30', '562.00'), call(3, 'TECHM', '880.00', '899.00', '896.00'),
  call(4, 'ITC', '402.10', '410.00', '405.25'), call(5, 'ZYDUSLIFE', '901.00', '930.50', '925.00')];

const GOLDEN = `Market X-Ray · data day 03 Dec 2026
Private, for education only. Not advice.

Buying (5)
1. APLAPOLLO · zone ₹1539.5–₹1603.8 · close ₹1575.00
2. ICICIGI · zone ₹1677.3–₹1736.0 · close ₹1700.00
3. BLUESTARCO · zone ₹1621.8–₹1764.0 · close ₹1760.00
4. INDUSINDBK · zone ₹906.00–₹1003.00 · close ₹926.00
5. SRF · zone ₹2569.5–₹2621.7 · close ₹2630.00

Selling (5)
1. KAYNES · zone ₹2809.0–₹2975.0 · close ₹2940.00
2. SBICARD · zone ₹565.80–₹591.30 · close ₹562.00
3. TECHM · zone ₹880.00–₹899.00 · close ₹896.00
4. ITC · zone ₹402.10–₹410.00 · close ₹405.25
5. ZYDUSLIFE · zone ₹901.00–₹930.50 · close ₹925.00

Left out
CONCORDBIO · Unavailable · possible corporate action

Settled 02 Dec 2026
Scanner: 3 right, 1 wrong, 1 flat of 5 · after costs +0.42% a call
Coin: no call closed`;

function fakeFetch(replies) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, fetchImpl };
}
const reply = (status, body = { ok: true }) => ({ status, json: async () => body });

test('NOTIFY-1 the card: 5 + 5 calls with zones and closes, left-out rows with the reason, settled results against the coin (golden)', () => {
  const text = cardText({
    dataDate: '2026-12-03', buying: BUY, selling: SELL, unavailable: [{ symbol: 'CONCORDBIO', reason: 'possible corporate action' }],
    settled: { day: '2026-12-02', scanner: { closed: 5, correct: 3, incorrect: 1, flat: 1, afterCostMeanPpm: 4180 }, coin: { closed: 0, correct: 0, incorrect: 0, flat: 0, afterCostMeanPpm: 0 } },
  });
  assert.equal(text, GOLDEN);
  assert.equal(cardText({ dataDate: '2026-12-03', buying: [], selling: [] }),
    'Market X-Ray · data day 03 Dec 2026\nPrivate, for education only. Not advice.\n\nBuying (0): none\n\nSelling (0): none');
  const long = Array.from({ length: 400 }, (_, i) => ({ symbol: `S${i}`, reason: 'possible corporate action' }));
  assert.throws(() => cardText({ dataDate: '2026-12-03', buying: [], selling: [], unavailable: long }), new RegExp(`Telegram takes ${MAX_CARD_CHARS}`));
});

test('NOTIFY-2 percentText rounds half away from zero to hundredths of a percent, with a real minus', () => {
  for (const [ppm, text] of [[4180, '+0.42%'], [-1018, '−0.10%'], [0, '0.00%'], [49, '0.00%'], [50, '+0.01%'], [-50, '−0.01%'], [1234567, '+123.46%']]) assert.equal(percentText(ppm), text);
  assert.throws(() => percentText(0.5), TypeError);
});

test('NOTIFY-3 sendTelegram posts plain text to the owner chat and needs 200 with ok true; the token never shows', async () => {
  const ok = fakeFetch([reply(200)]);
  await sendTelegram({ token: TOKEN, chatId: CHAT, text: GOLDEN, fetchImpl: ok.fetchImpl });
  assert.equal(ok.calls[0].url, `${TELEGRAM_API}/bot${TOKEN}/sendMessage`);
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { chat_id: CHAT, text: GOLDEN, disable_web_page_preview: true });
  assert.equal(ok.calls[0].init.method, 'POST');
  for (const [replies, code] of [[[reply(401)], 'http_error'], [[reply(200, { ok: false })], 'http_error'], [[new Error(`connect ECONNREFUSED ${TELEGRAM_API}/bot${TOKEN}`)], 'network_error']]) {
    const f = fakeFetch(replies);
    await assert.rejects(sendTelegram({ token: TOKEN, chatId: CHAT, text: 'x', fetchImpl: f.fetchImpl }), (e) => isAdapterError(e, code) && !e.message.includes(TOKEN.split(':')[1]));
  }
  await assert.rejects(sendTelegram({ token: 'nope', chatId: CHAT, text: 'x', fetchImpl: ok.fetchImpl }), (e) => isAdapterError(e, 'config_invalid'));
  await assert.rejects(sendTelegram({ token: TOKEN, chatId: '@owner', text: 'x', fetchImpl: ok.fetchImpl }), (e) => isAdapterError(e, 'config_invalid'));
});

test('NOTIFY-4 the ping goes only after Telegram accepts the card; a failed card throws with no ping (Q5)', async () => {
  const good = fakeFetch([reply(200), reply(200)]);
  assert.deepEqual(await deliverMorning({ text: GOLDEN, token: TOKEN, chatId: CHAT, pingUrl: PING, fetchImpl: good.fetchImpl }), { cardSent: true, pinged: true, pingError: null });
  assert.deepEqual(good.calls.map((c) => c.url), [`${TELEGRAM_API}/bot${TOKEN}/sendMessage`, PING]);

  const refused = fakeFetch([reply(502), reply(200)]);
  await assert.rejects(deliverMorning({ text: GOLDEN, token: TOKEN, chatId: CHAT, pingUrl: PING, fetchImpl: refused.fetchImpl }), (e) => isAdapterError(e, 'http_error') && e.status === 502);
  assert.equal(refused.calls.length, 1, 'no ping after a failed card, so the monitor alerts');

  const silentMonitor = fakeFetch([reply(200), reply(503)]);
  const r = await deliverMorning({ text: GOLDEN, token: TOKEN, chatId: CHAT, pingUrl: PING, fetchImpl: silentMonitor.fetchImpl });
  assert.equal(r.cardSent, true, 'a sent card is reported sent, so it is not sent twice');
  assert.equal(r.pinged, false);
  assert.match(r.pingError, /HTTP 503/);
  assert.doesNotMatch(r.pingError, /1f2e3d4c/, 'the ping URL is a secret too');
});

test('NOTIFY-5 pingMonitor needs an https URL and a 200', async () => {
  const f = fakeFetch([reply(200)]);
  await pingMonitor({ url: PING, fetchImpl: f.fetchImpl });
  assert.deepEqual(f.calls, [{ url: PING, init: { method: 'GET' } }]);
  await assert.rejects(pingMonitor({ url: 'http://hc-ping.com/x', fetchImpl: f.fetchImpl }), (e) => isAdapterError(e, 'config_invalid'));
  await assert.rejects(pingMonitor({ url: PING, fetchImpl: fakeFetch([reply(404)]).fetchImpl }), (e) => isAdapterError(e, 'http_error') && e.status === 404);
});
