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

/**
 * Start the local callback server. `onRequestToken(token)` runs once per successful
 * redirect and returns the text to show. Resolves to { port, done, close }.
 */
export function startCallbackServer({ port, onRequestToken, host = '127.0.0.1', timeoutMs = 5 * 60 * 1000 }) {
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
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${host}`);
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const status = url.searchParams.get('status');
    const token = url.searchParams.get('request_token');
    if (status !== 'success' || !isRequestToken(token)) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Login failed', 'Kite did not return a successful login. Close this tab and run the login again.'));
      finish(new Error(`Kite redirect without a successful login (status ${status ?? 'missing'})`));
      return;
    }
    try {
      const text = await onRequestToken(token);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Logged in', `${text} You can close this tab.`));
      finish(null, text);
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Login failed', 'The token exchange with Kite failed. See the terminal for details.'));
      finish(error);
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

export async function main({ env = process.env, print = console.log, fetchImpl = fetch } = {}) {
  const config = loadConfig(env);
  const secret = requireSecret(config);
  const file = sessionFile(env);
  const { done } = await startCallbackServer({
    port: config.port,
    onRequestToken: async (requestToken) => {
      const result = await exchangeRequestToken({ apiKey: config.apiKey, apiSecret: secret, requestToken, fetchImpl });
      const record = sessionRecord(result, Date.now());
      saveSession(file, record);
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
