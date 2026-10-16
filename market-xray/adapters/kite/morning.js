#!/usr/bin/env node
// Morning Kite login for a scheduled job. At 07:45 IST on weekdays launchd runs this
// script: if today's Kite session is missing it starts the login helper (waiting until
// 11:00 IST, or 30 minutes for a late run), opens the Kite login page in the browser,
// shows a Mac notification and sends an iMessage to the user's own phone. Only a
// successful login or the deadline ends the wait; a stray or failed request to the helper
// is logged and the helper keeps listening. After the user logs in on this Mac, it saves
// the session and runs the morning refresh (REFRESH_STEPS): from 08:02 IST the daily bars,
// the scan and the Calls tab (npm run calls), then from 09:00 IST (the earliest a list without Last-Modified can be
// dated, MASTER.md) the instrument lists, the universe and history. The store comes from
// MX_STORE, which the installed kite-morning.command sets. The login itself is always
// done by the user; this script never sees a password or TOTP, and never prints the API
// secret, the access token or the login link.
//   npm run kite:morning                     the scheduled run (node adapters/kite/morning.js)
//   node adapters/kite/morning.js --setup    save the iMessage address and send a test
//   node adapters/kite/morning.js --install  install the 07:45 weekday launchd job
//   node adapters/kite/morning.js --uninstall
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, unlinkSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadConfig, requireSecret, loginUrl, sessionFile, configDir, parseEnv } from './config.js';
import { exchangeRequestToken, saveSession, sessionRecord, loadSession } from './session.js';
import { startCallbackServer } from './login.js';
import { FALLBACK_READY_IST } from './master.js';

export const JOB_LABEL = 'in.marketxray.kite-morning';
export const SCHEDULE = Object.freeze({ hour: 7, minute: 45, weekdays: Object.freeze([1, 2, 3, 4, 5]) });
/** The helper waits for the login until this IST time, and at least MIN_WAIT_MS. */
export const DEADLINE_IST = Object.freeze({ hour: 11, minute: 0 });
export const MIN_WAIT_MS = 30 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** A session's daily bar is final from 08:00 IST the next day (BARS); the refresh fetches it from 08:02. */
export const BARS_READY_IST = Object.freeze({ hour: 8, minute: 2 });
/** The calls enter at 09:30 IST (BOARD): the Calls tab is refreshed once that minute's candles exist. */
export const ENTRIES_READY_IST = Object.freeze({ hour: 9, minute: 35 });

/** The morning refresh in order, each step from its IST time; a failed step never stops the next. */
export const REFRESH_STEPS = Object.freeze([
  { name: 'bars', at: BARS_READY_IST, args: ['adapters/kite/daily-bars.js'] },
  { name: 'scan', at: BARS_READY_IST, args: ['jobs/scan.js'] },
  { name: 'instruments', at: FALLBACK_READY_IST, args: ['adapters/kite/instruments.js'] },
  { name: 'universe', at: FALLBACK_READY_IST, args: ['adapters/kite/build-universe.js'] },
  { name: 'history', at: FALLBACK_READY_IST, args: ['jobs/history.js', '--universe'] },
  { name: 'calls', at: ENTRIES_READY_IST, args: ['jobs/calls.js'] },
].map((step) => Object.freeze({ ...step, args: Object.freeze(step.args) })));

/** Reminder texts. The three that name the login deadline take it as HH:MM IST (loginDeadline). */
export const MESSAGES = Object.freeze({
  title: 'Market X-Ray',
  waiting: (deadline) => `Kite login is waiting on your Mac. The login page is open in your browser; log in there by ${deadline} IST.`,
  phoneWaiting: (deadline) => `Market X-Ray: Kite login is waiting on your Mac. Log in on the Mac (the page is open in the browser) by ${deadline} IST.`,
  done: 'Kite login done. Morning refresh finished.',
  refreshFailed: 'Kite login done, but the morning refresh had a problem. See ~/Library/Logs/market-xray.',
  timeout: (deadline) => `Kite login was not completed by ${deadline} IST. Run npm run kite:login when you are at the Mac.`,
  busy: 'A Kite login helper is already running on port 8765.',
  test: 'Market X-Ray test: morning Kite login reminders will arrive like this at 7:45 IST on weekdays.',
});

// Messages can answer "AppleEvent handler failed" while it is starting or busy, so the
// script launches it, waits, and retries the send a few times before giving up.
const MESSAGES_SCRIPT = [
  'on run argv',
  'set theHandle to item 1 of argv',
  'set theText to item 2 of argv',
  'tell application "Messages" to launch',
  'delay 2',
  'repeat with attempt from 1 to 5',
  'try',
  'tell application "Messages"',
  'set theService to 1st account whose service type = iMessage',
  'send theText to participant theHandle of theService',
  'end tell',
  'return "sent on attempt " & attempt',
  'on error errMsg number errNum',
  'if attempt = 5 then error errMsg number errNum',
  'delay 3',
  'end try',
  'end repeat',
  'end run',
];
const NOTIFY_SCRIPT = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', 'end run'];

/** osascript arguments that pass values as argv, so no text is ever spliced into the script. */
export function osascriptArgs(lines, values) {
  return [...lines.flatMap((line) => ['-e', line]), ...values];
}

/** Milliseconds from nowMs to an IST clock time on the same IST date (negative once it has passed). */
function msUntilIst(nowMs, time) {
  const istNow = nowMs + IST_OFFSET_MS;
  const istMidnight = istNow - (istNow % 86400000);
  return istMidnight + (time.hour * 60 + time.minute) * 60000 - IST_OFFSET_MS - nowMs;
}

/** Milliseconds to wait for the login: until DEADLINE_IST today, and at least MIN_WAIT_MS. */
export function waitMsUntilDeadline(nowMs, deadline = DEADLINE_IST) {
  return Math.max(MIN_WAIT_MS, msUntilIst(nowMs, deadline));
}

/** The login wait of a run started at nowMs, and its end as HH:MM IST for the reminder texts. */
export function loginDeadline(nowMs) {
  const waitMs = waitMsUntilDeadline(nowMs);
  return { waitMs, text: new Date(nowMs + waitMs + IST_OFFSET_MS).toISOString().slice(11, 16) };
}

/**
 * Milliseconds until the day's instrument lists can be dated without Last-Modified
 * (FALLBACK_READY_IST, 09:00 IST), or 0 from then on. An earlier fetch is refused with
 * snapshot_date, so the morning refresh waits for it.
 */
export function msUntilListsReady(nowMs) {
  return Math.max(0, msUntilIst(nowMs, FALLBACK_READY_IST));
}

/** The IST calendar date of an instant, YYYY-MM-DD. */
export function istDateOf(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** True when the saved session is valid now and was created on today's IST date. */
export function hasTodaysSession(loaded, nowMs) {
  if (!loaded.ok) return false;
  const created = Date.parse(loaded.session.loginTime ?? '');
  return Number.isFinite(created) && istDateOf(created) === istDateOf(nowMs);
}

/** An iMessage address: a phone number with country code, or an email address (Apple ID). */
export function checkHandle(value) {
  const text = String(value ?? '').trim();
  const phone = text.replace(/[\s()-]/g, '');
  if (/^\+[1-9][0-9]{7,14}$/.test(phone)) return { ok: true, handle: phone };
  // A plain 10-digit Indian mobile number gets the +91 country code.
  if (/^[6-9][0-9]{9}$/.test(phone)) return { ok: true, handle: `+91${phone}` };
  if (/^[^\s@]{1,64}@[^\s@]{1,253}\.[A-Za-z]{2,}$/.test(text)) return { ok: true, handle: text };
  return { ok: false, problem: 'use a mobile number (10 digits, or with its country code such as +91 98765 43210) or the email address of your Apple ID' };
}

const xml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The launchd property list for the weekday 07:45 job. The job opens a Terminal window
 * that runs the morning script: macOS lets a visible app (Terminal, once allowed) control
 * Messages, but blocks the same from a background job.
 */
export function plistXml({ programArguments, workingDirectory, logDir, pathDirs = [] }) {
  const intervals = SCHEDULE.weekdays.map((day) => `    <dict><key>Weekday</key><integer>${day}</integer><key>Hour</key><integer>${SCHEDULE.hour}</integer><key>Minute</key><integer>${SCHEDULE.minute}</integer></dict>`).join('\n');
  const args = programArguments.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(JOB_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key><string>${xml(workingDirectory)}</string>
  <key>StartCalendarInterval</key>
  <array>
${intervals}
  </array>
  <key>StandardOutPath</key><string>${xml(join(logDir, 'morning.out.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logDir, 'morning.err.log'))}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml([...pathDirs, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'))}</string></dict>
</dict>
</plist>
`;
}

const sh = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/** The .command file Terminal runs: change to the product folder, set the store, run the morning script. */
export function commandFileText({ node, repoDir, extraArgs = [], store }) {
  return ['#!/bin/zsh', `cd ${sh(repoDir)} || exit 1`, ...(store ? [`export MX_STORE=${sh(store)}`] : []),
    [sh(node), sh('adapters/kite/morning.js'), ...extraArgs.map(sh)].join(' '),
    'echo', "echo 'Market X-Ray morning job finished. You can close this window.'", ''].join('\n');
}

// ---------------------------------------------------------------- side effects

const run = (file, args, options = {}) => new Promise((resolveRun) => {
  execFile(file, args, { timeout: options.timeoutMs ?? 120000, cwd: options.cwd }, (error, stdout, stderr) => {
    resolveRun({ ok: !error, code: error ? (error.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) });
  });
});

const notifyFile = (env) => join(configDir(env), 'notify.env');
const logDirOf = () => join(homedir(), 'Library', 'Logs', 'market-xray');

function log(line) {
  const dir = logDirOf();
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'morning.log'), `${new Date().toISOString()} ${line}\n`);
  console.log(line);
}

async function macNotify(text) {
  return run('osascript', osascriptArgs(NOTIFY_SCRIPT, [MESSAGES.title, text]));
}

async function phoneNotify(env, text) {
  const file = notifyFile(env);
  if (!existsSync(file)) return { ok: false, stderr: 'no notify.env: run node adapters/kite/morning.js --setup' };
  const handle = parseEnv(readFileSync(file, 'utf8')).IMESSAGE_TO;
  const checked = checkHandle(handle);
  if (!checked.ok) return { ok: false, stderr: `notify.env IMESSAGE_TO is not valid: ${checked.problem}` };
  return run('osascript', osascriptArgs(MESSAGES_SCRIPT, [checked.handle, text]));
}

async function refresh(repoDir) {
  let ok = true;
  for (const { name, at, args } of REFRESH_STEPS) {
    const waitMs = Math.max(0, msUntilIst(Date.now(), at));
    if (waitMs > 0) {
      log(`waiting until ${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')} IST to run ${name}; keep this window open`);
      await new Promise((resolveWait) => { setTimeout(resolveWait, waitMs); });
    }
    const result = await run(process.execPath, args, { cwd: repoDir, timeoutMs: 600000 });
    log(`refresh ${name}: ${result.ok ? 'ok' : `failed (exit ${result.code})`}`);
    for (const line of `${result.stdout}\n${result.stderr}`.split('\n').filter(Boolean).slice(-6)) log(`  ${line}`);
    ok &&= result.ok;
  }
  return ok;
}

async function scheduledRun({ env = process.env } = {}) {
  const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const now = Date.now();
  const loaded = loadSession(sessionFile(env), now);
  if (hasTodaysSession(loaded, now)) {
    log('Kite session for today already exists; refreshing only.');
    const ok = await refresh(repoDir);
    if (!ok) await macNotify(MESSAGES.refreshFailed);
    return;
  }
  const config = loadConfig(env);
  const secret = requireSecret(config);
  const deadline = loginDeadline(now);
  let server;
  try {
    server = await startCallbackServer({
      port: config.port,
      timeoutMs: deadline.waitMs,
      // Hours of waiting must not be cancelled by a stray request: only a login or the deadline ends it.
      keepWaiting: true,
      onProblem: (message) => log(`login attempt not accepted, still waiting: ${message}`),
      onRequestToken: async (requestToken) => {
        const result = await exchangeRequestToken({ apiKey: config.apiKey, apiSecret: secret, requestToken });
        const record = sessionRecord(result, Date.now());
        saveSession(sessionFile(env), record);
        return `Logged in to Kite. Session valid until ${record.expiresAt}.`;
      },
    });
  } catch (error) {
    log(`login helper not started: ${error.code === 'EADDRINUSE' ? 'port in use' : error.message}`);
    await macNotify(MESSAGES.busy);
    return;
  }
  await run('open', [loginUrl(config.apiKey)]);
  await macNotify(MESSAGES.waiting(deadline.text));
  const phone = await phoneNotify(env, MESSAGES.phoneWaiting(deadline.text));
  log(`waiting for the Kite login; phone message ${phone.ok ? 'sent' : `not sent (exit ${phone.code}: ${(phone.stderr || phone.stdout).trim().slice(0, 200)})`}`);
  try {
    const text = await server.done;
    log(text);
  } catch (error) {
    log(`login not completed: ${error.message}`);
    await macNotify(MESSAGES.timeout(deadline.text));
    return;
  }
  const ok = await refresh(repoDir);
  await macNotify(ok ? MESSAGES.done : MESSAGES.refreshFailed);
}

async function setup({ env = process.env } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((r) => rl.question(q, r));
  let checked;
  for (;;) {
    checked = checkHandle(await ask('Send iMessage reminders to (your phone number with country code, or your Apple ID email): '));
    if (checked.ok) break;
    console.log(`  ${checked.problem}`);
  }
  rl.close();
  const file = notifyFile(env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `# Market X-Ray reminders. Private, outside the repository.\nIMESSAGE_TO=${checked.handle}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  console.log(`Saved to ${file}. Sending a test Mac notification and iMessage now; if macOS asks to allow control of Messages, click Allow.`);
  const mac = await macNotify(MESSAGES.test);
  const phone = await phoneNotify(env, MESSAGES.test);
  console.log(`Mac notification: ${mac.ok ? 'sent' : `failed: ${mac.stderr.trim()}`}`);
  console.log(`iMessage: ${phone.ok ? 'sent (check your phone)' : `failed: ${phone.stderr.trim()}`}`);
}

const supportDir = () => join(homedir(), 'Library', 'Application Support', 'market-xray');

/** Write a .command file for Terminal and return its path. */
function writeCommand(name, extraArgs = [], store = undefined) {
  const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  mkdirSync(supportDir(), { recursive: true, mode: 0o700 });
  const file = join(supportDir(), name);
  writeFileSync(file, commandFileText({ node: process.execPath, repoDir, extraArgs, store }), { mode: 0o700 });
  chmodSync(file, 0o700);
  return file;
}

async function install() {
  const uid = process.getuid();
  const plistPath = join(homedir(), 'Library', 'LaunchAgents', `${JOB_LABEL}.plist`);
  const logDir = logDirOf();
  mkdirSync(logDir, { recursive: true });
  // The refresh's store: MX_STORE when set at install time, else the Supabase store chosen on 12 Oct 2026.
  const store = String(process.env.MX_STORE ?? '').trim() || 'supabase';
  const command = writeCommand('kite-morning.command', [], store);
  writeFileSync(plistPath, plistXml({ programArguments: ['/usr/bin/open', '-a', 'Terminal', command], workingDirectory: supportDir(), logDir }));
  await run('launchctl', ['bootout', `gui/${uid}`, plistPath]);
  const loaded = await run('launchctl', ['bootstrap', `gui/${uid}`, plistPath]);
  console.log(loaded.ok
    ? `Installed ${plistPath}: weekdays at ${SCHEDULE.hour}:${String(SCHEDULE.minute).padStart(2, '0')} local time, store ${store}. Logs in ${logDir}.`
    : `launchctl bootstrap failed: ${loaded.stderr.trim()}`);
}

async function uninstall() {
  const uid = process.getuid();
  const plistPath = join(homedir(), 'Library', 'LaunchAgents', `${JOB_LABEL}.plist`);
  await run('launchctl', ['bootout', `gui/${uid}`, plistPath]);
  if (existsSync(plistPath)) unlinkSync(plistPath);
  for (const name of ['kite-morning.command', 'kite-morning-test.command']) {
    const file = join(supportDir(), name);
    if (existsSync(file)) unlinkSync(file);
  }
  console.log(`Removed ${JOB_LABEL}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const flag = process.argv[2];
  const action = { '--setup': setup, '--install': install, '--uninstall': uninstall,
    // Opens Terminal running --test-notify, the same path the scheduled job takes.
    '--test-terminal': async () => { await run('open', ['-a', 'Terminal', writeCommand('kite-morning-test.command', ['--test-notify'])]); console.log('Opened Terminal for the test.'); },
    '--test-notify': async () => {
    const mac = await macNotify(MESSAGES.test);
    const phone = await phoneNotify(process.env, MESSAGES.test);
    log(`test: Mac ${mac.ok ? 'sent' : `failed (exit ${mac.code}: ${mac.stderr.trim().slice(0, 160)})`}, iMessage ${phone.ok ? 'sent' : `failed (exit ${phone.code}: ${(phone.stderr || phone.stdout).trim().slice(0, 200)})`}`);
  } }[flag] ?? scheduledRun;
  action().catch((error) => { log(`morning job error: ${error.message}`); process.exitCode = 1; });
}
