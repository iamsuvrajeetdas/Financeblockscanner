#!/usr/bin/env node
// Kite login helper. Prints the Kite login link, listens on 127.0.0.1 for Kite's
// redirect, exchanges the one-time request_token for the day's access token and
// saves it privately. You log in to Kite yourself in your browser; this tool never
// sees your password and never prints the secret or the token.
//   npm run kite:login
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CALLBACK_PATH, loadConfig, requireSecret, loginUrl, redirectUrl, sessionFile } from './config.js';
import { exchangeRequestToken, saveSession, sessionRecord, isRequestToken } from './session.js';

const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem">${text}</body>`;

/** Sec-Fetch values of a top-level navigation, which is how the browser follows Kite's redirect. */
const NAVIGATION = Object.freeze({ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' });

/**
 * Whether a request may be Kite's redirect: its Host is this server on 127.0.0.1 or localhost
 * (421 otherwise, which also defeats DNS rebinding), and any Sec-Fetch-Mode or Sec-Fetch-Dest
 * header says top-level navigation (403 otherwise: an image, script or fetch from another
 * page is not a login redirect).
 * @returns {number | null} the refusal status, or null to accept
 */
function refusal(req, port) {
  const host = typeof req.headers.host === 'string' ? req.headers.host.toLowerCase() : '';
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 421;
  for (const [name, value] of Object.entries(NAVIGATION)) {
    if (req.headers[name] !== undefined && req.headers[name] !== value) return 403;
  }
  return null;
}

/**
 * Start the local callback server. `onRequestToken(token)` runs once per successful
 * redirect and returns the text to show. Resolves to { port, done, close }.
 * Requests with a foreign Host (421) or that are not a top-level navigation (403) are
 * refused and never end the wait. By default an unsuccessful redirect or a failed token
 * exchange ends it at once (npm run kite:login); with keepWaiting, only a successful login
 * or the timeout ends it, and each refused attempt is passed to onProblem (the morning job,
 * which waits for hours and must not be cancelled by a stray request).
 * @param {{ port: number, onRequestToken: (token: string) => Promise<string>, host?: string, timeoutMs?: number,
 *   keepWaiting?: boolean, onProblem?: (message: string) => void }} options
 */
export function startCallbackServer({ port, onRequestToken, host = '127.0.0.1', timeoutMs = 5 * 60 * 1000, keepWaiting = false, onProblem = () => {} }) {
  let settle;
  const done = new Promise((resolveDone, rejectDone) => { settle = { resolveDone, rejectDone }; });
  done.catch(() => {});
  let finished = false;
  const finish = (error, value) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (error) settle.rejectDone(error); else settle.resolveDone(value);
  };
  // With keepWaiting, a problem is reported and the server goes on listening for the real redirect.
  const problem = (error) => {
    if (keepWaiting) onProblem(error.message);
    else finish(error);
  };
  const again = keepWaiting ? ' The helper is still waiting: log in again from the Kite login page.' : ' Close this tab and run the login again.';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${host}`);
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const refused = refusal(req, server.address().port);
    if (refused !== null) {
      res.writeHead(refused, { 'Content-Type': 'text/plain' }).end(refused === 421 ? 'Misdirected request' : 'Not a login redirect');
      return;
    }
    const status = url.searchParams.get('status');
    const token = url.searchParams.get('request_token');
    if (status !== 'success' || !isRequestToken(token)) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Login failed', `Kite did not return a successful login.${again}`));
      problem(new Error(`Kite redirect without a successful login (status ${status ?? 'missing'})`));
      return;
    }
    try {
      const text = await onRequestToken(token);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Logged in', `${text} You can close this tab.`));
      finish(null, text);
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Login failed', `The token exchange with Kite failed. See the terminal for details.${keepWaiting ? again : ''}`));
      problem(error);
    }
  });
  const timer = setTimeout(() => finish(new Error(`no Kite redirect within ${Math.round(timeoutMs / 1000)} seconds`)), timeoutMs);
  return new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(port, host, () => {
      const close = () => new Promise((r) => server.close(() => r()));
      done.finally(() => close()).catch(() => {});
      resolveStart({ port: server.address().port, done, close });
    });
  });
}

/**
 * Trade a redirect's one-time request_token for the day's access token and save the session
 * privately: npm run kite:login, and the live page's Log in link (adapters/kite/live.js).
 * @param {{ config: { apiKey: string, apiSecret: string, file: string }, file: string, requestToken: string,
 *   fetchImpl?: typeof fetch, now?: () => number }} options
 * @returns {Promise<{ result: object, record: object }>} the exchange result and the saved session record
 */
export async function saveLogin({ config, file, requestToken, fetchImpl = fetch, now = () => Date.now() }) {
  const result = await exchangeRequestToken({ apiKey: config.apiKey, apiSecret: requireSecret(config), requestToken, fetchImpl });
  const record = sessionRecord(result, now());
  saveSession(file, record);
  return { result, record };
}

export async function main({ env = process.env, print = console.log, fetchImpl = fetch } = {}) {
  const config = loadConfig(env);
  requireSecret(config);
  const file = sessionFile(env);
  const { done } = await startCallbackServer({
    port: config.port,
    onRequestToken: async (requestToken) => {
      const { result, record } = await saveLogin({ config, file, requestToken, fetchImpl });
      return `Logged in to Kite as ${result.userName ?? result.userId ?? 'your account'}. Session valid until ${record.expiresAt}.`;
    },
  });
  print(`Your Kite app's redirect URL must be exactly: ${redirectUrl(config.port)}`);
  print('Open this link and log in to Kite yourself:');
  print(`  ${loginUrl(config.apiKey)}`);
  print('Waiting for Kite to redirect back (5 minutes)...');
  const text = await done;
  print(text);
  print(`Session saved privately to ${file}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
