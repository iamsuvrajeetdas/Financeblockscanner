// The morning card and the watchdog ping (design steps 8–9, eng review Q5). Owner-only until the
// SEBI gate: the card is labelled private and education-only. The card is plain text (no parse
// mode, so no escaping) sent with the Telegram Bot API; the watchdog is a GET to the cron monitor's
// ping URL (for example healthchecks.io). The ping goes only after the card is accepted, or alone on
// a day with no session, so a failed card leaves the monitor silent and it alerts at 09:10 IST.
// The bot token never appears in a message: it is redacted from every error.
import { AdapterError } from './errors.js';
import { formatDate } from '../src/time.js';
import { SEP } from '../src/text.js';

export const TELEGRAM_API = 'https://api.telegram.org';
export const MAX_CARD_CHARS = 4096;

/** A per-call return in ppm as a signed percent with two decimals: -1018 → '-0.10%'. */
export function percentText(ppm) {
  if (!Number.isSafeInteger(ppm)) throw new TypeError('ppm must be a safe integer');
  const hundredths = Math.round(Math.abs(ppm) / 100);
  const sign = ppm > 0 && hundredths > 0 ? '+' : ppm < 0 && hundredths > 0 ? '−' : '';
  return `${sign}${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}%`;
}

const armLine = (label, arm) => (arm === null || arm.closed === 0 ? `${label}: no call closed`
  : `${label}: ${arm.correct} right, ${arm.incorrect} wrong, ${arm.flat} flat of ${arm.closed}${SEP}after costs ${percentText(arm.afterCostMeanPpm)} a call`);

/**
 * The morning card for a sealed data day.
 * @param {{ dataDate: string, buying: object[], selling: object[], unavailable?: { symbol: string, reason: string }[],
 *   settled?: { day: string, scanner: object | null, coin: object | null } | null }} card
 *   buying/selling: the seal's calls ({rank, symbol, zoneLow, zoneHigh, close}); unavailable: stocks left out, with the reason;
 *   settled: the calls closed on `day`, per arm {closed, correct, incorrect, flat, afterCostMeanPpm}.
 */
export function cardText({ dataDate, buying, selling, unavailable = [], settled = null }) {
  const lines = [`Market X-Ray${SEP}data day ${formatDate(dataDate)}`, 'Private, for education only. Not advice.'];
  for (const [label, calls] of [['Buying', buying], ['Selling', selling]]) {
    lines.push('', `${label} (${calls.length})${calls.length === 0 ? ': none' : ''}`);
    for (const c of calls) lines.push(`${c.rank}. ${c.symbol}${SEP}zone ₹${c.zoneLow}–₹${c.zoneHigh}${SEP}close ₹${c.close}`);
  }
  if (unavailable.length > 0) {
    lines.push('', 'Left out');
    for (const u of unavailable) lines.push(`${u.symbol}${SEP}Unavailable${SEP}${u.reason}`);
  }
  if (settled !== null) {
    lines.push('', `Settled ${formatDate(settled.day)}`, armLine('Scanner', settled.scanner), armLine('Coin', settled.coin));
  }
  const text = lines.join('\n');
  if (text.length > MAX_CARD_CHARS) throw new TypeError(`the card is ${text.length} characters; Telegram takes ${MAX_CARD_CHARS}`);
  return text;
}

async function call(area, fetchImpl, url, init, secrets) {
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new AdapterError({ code: 'network_error', area, problem: String(error?.message ?? error), secrets });
  }
  if (response.status !== 200) throw new AdapterError({ code: 'http_error', area, status: response.status, problem: 'the request was refused', secrets });
  return response;
}

/**
 * Send one plain-text message to the owner's chat. Resolves once Telegram answers 200 with ok true.
 * @param {{ token: string, chatId: string, text: string, fetchImpl?: typeof fetch }} args
 */
export async function sendTelegram({ token, chatId, text, fetchImpl = globalThis.fetch }) {
  if (typeof token !== 'string' || !/^[0-9]+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new AdapterError({ code: 'config_invalid', area: 'Telegram', problem: 'the bot token is not <digits>:<key>', hint: 'Set TELEGRAM_BOT_TOKEN to the token BotFather gave.', secrets: [String(token)] });
  }
  if (typeof chatId !== 'string' || !/^-?[0-9]{1,20}$/.test(chatId)) {
    throw new AdapterError({ code: 'config_invalid', area: 'Telegram', problem: 'the chat id is not a number', hint: 'Set TELEGRAM_CHAT_ID to the owner chat id.' });
  }
  const response = await call('Telegram sendMessage', fetchImpl, `${TELEGRAM_API}/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  }, [token]);
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (body?.ok !== true) throw new AdapterError({ code: 'http_error', area: 'Telegram sendMessage', status: 200, problem: 'Telegram answered without ok', secrets: [token] });
}

/**
 * Ping the cron monitor once. The URL is a secret too (anyone holding it can silence the watchdog).
 * @param {{ url: string, fetchImpl?: typeof fetch }} args
 */
export async function pingMonitor({ url, fetchImpl = globalThis.fetch }) {
  if (typeof url !== 'string' || !url.startsWith('https://')) {
    throw new AdapterError({ code: 'config_invalid', area: 'cron monitor', problem: 'the ping URL is not https', hint: 'Set HEALTHCHECK_PING_URL to the check\'s ping URL.', secrets: [String(url)] });
  }
  await call('cron monitor ping', fetchImpl, url, { method: 'GET' }, [url]);
}

/**
 * The morning delivery: the card, then the ping. A card that fails throws before the ping, so the
 * monitor alerts and the caller leaves the 'card' step undone for the next run (Q5). A ping that
 * fails after the card is reported, not thrown: the card is sent and must not be sent twice, and
 * the silent monitor alerts anyway. On a day with no session the caller pings alone.
 * @param {{ text: string, token: string, chatId: string, pingUrl: string, fetchImpl?: typeof fetch }} args
 * @returns {Promise<{ cardSent: true, pinged: boolean, pingError: string | null }>}
 */
export async function deliverMorning({ text, token, chatId, pingUrl, fetchImpl = globalThis.fetch }) {
  await sendTelegram({ token, chatId, text, fetchImpl });
  try {
    await pingMonitor({ url: pingUrl, fetchImpl });
    return { cardSent: true, pinged: true, pingError: null };
  } catch (error) {
    if (!(error instanceof AdapterError)) throw error;
    return { cardSent: true, pinged: false, pingError: error.message };
  }
}
