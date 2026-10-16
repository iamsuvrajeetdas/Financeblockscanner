// The morning Kite job's pure parts: deadline maths, the launchd plist, how values reach
// osascript, iMessage address checks and the today's-session rule. Nothing here runs
// osascript, launchctl or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  waitMsUntilDeadline, MIN_WAIT_MS, istDateOf, hasTodaysSession, checkHandle, plistXml, commandFileText, osascriptArgs, SCHEDULE, JOB_LABEL, MESSAGES,
  loginDeadline, msUntilListsReady, REFRESH_STEPS,
} from '../adapters/kite/morning.js';
import { listValidity } from '../adapters/kite/master.js';

const ist = (text) => Date.parse(`${text}+05:30`);

test('KITE-40 the login helper waits until 11:00 IST, and at least 30 minutes', () => {
  assert.equal(waitMsUntilDeadline(ist('2026-10-14T07:45:00')), 3.25 * 3600000);
  assert.equal(waitMsUntilDeadline(ist('2026-10-14T10:50:00')), MIN_WAIT_MS, 'close to the deadline still waits 30 minutes');
  assert.equal(waitMsUntilDeadline(ist('2026-10-14T15:00:00')), MIN_WAIT_MS, 'after the deadline waits 30 minutes');
  // The IST date boundary sits at 18:30 UTC.
  assert.equal(istDateOf(Date.parse('2026-10-13T18:29:59Z')), '2026-10-13');
  assert.equal(istDateOf(Date.parse('2026-10-13T18:30:00Z')), '2026-10-14');
});

test("KITE-41 only a valid session created on today's IST date skips the login", () => {
  const now = ist('2026-10-14T07:45:00');
  const session = (loginTime) => ({ ok: true, session: { accessToken: 'x', expiresAt: '2026-10-15T00:30:00.000Z', loginTime } });
  assert.equal(hasTodaysSession(session('2026-10-14T02:00:00.000Z'), now), true, '07:30 IST today');
  assert.equal(hasTodaysSession(session('2026-10-13T06:44:09.000Z'), now), false, 'yesterday');
  assert.equal(hasTodaysSession({ ok: false, reason: 'expired' }, now), false);
  assert.equal(hasTodaysSession(session(undefined), now), false);
});

test('KITE-42 iMessage addresses are a mobile number (10-digit Indian or with country code) or an email', () => {
  assert.deepEqual(checkHandle(' +91 98765 43210 '), { ok: true, handle: '+919876543210' });
  assert.deepEqual(checkHandle('+1 (415) 555-0100'), { ok: true, handle: '+14155550100' });
  assert.deepEqual(checkHandle('someone@example.com'), { ok: true, handle: 'someone@example.com' });
  assert.deepEqual(checkHandle('98765 43210'), { ok: true, handle: '+919876543210' }, 'a 10-digit Indian mobile gets +91');
  for (const bad of ['5876543210', '987654321', '+0123456789', '', 'not an address', '+91 98765', 'a@b']) assert.equal(checkHandle(bad).ok, false, bad);
});

test('KITE-43 osascript values travel as argv, never inside the script text', () => {
  const tricky = 'x" & (do shell script "echo hi") & "';
  const args = osascriptArgs(['on run argv', 'end run'], ['+919876543210', tricky]);
  assert.deepEqual(args, ['-e', 'on run argv', '-e', 'end run', '+919876543210', tricky]);
  assert.ok(!args.slice(0, 4).some((a) => a.includes(tricky)));
});

test('KITE-44 the launchd plist opens Terminal on weekdays at 07:45, with escaped absolute paths', () => {
  const command = '/Users/a/Library/Application Support/market-xray/R&D/kite-morning.command';
  const text = plistXml({ programArguments: ['/usr/bin/open', '-a', 'Terminal', command], workingDirectory: '/Users/a/Library/Application Support/market-xray', logDir: '/Users/a/Library/Logs/market-xray' });
  assert.match(text, new RegExp(`<key>Label</key><string>${JOB_LABEL.replaceAll('.', '\\.')}</string>`));
  assert.equal((text.match(/<key>Weekday<\/key>/g) ?? []).length, 5);
  for (const day of SCHEDULE.weekdays) assert.ok(text.includes(`<key>Weekday</key><integer>${day}</integer><key>Hour</key><integer>7</integer><key>Minute</key><integer>45</integer>`));
  assert.ok(text.includes('<string>/usr/bin/open</string>') && text.includes('<string>Terminal</string>'));
  assert.ok(text.includes('<string>/Users/a/Library/Application Support/market-xray/R&amp;D/kite-morning.command</string>'), 'ampersand escaped');
  assert.ok(!text.includes('R&D'), 'no raw ampersand');
  assert.ok(text.includes('<string>/usr/bin:/bin:/usr/sbin:/sbin</string>'));
  assert.ok(text.includes('morning.out.log') && text.includes('morning.err.log'));
});

test('KITE-46 the Terminal command file quotes every path and argument', () => {
  const text = commandFileText({ node: "/opt/no'de/bin/node", repoDir: '/Users/a/New project/market-xray', extraArgs: ['--test-notify'] });
  const lines = text.split('\n');
  assert.equal(lines[0], '#!/bin/zsh');
  assert.equal(lines[1], "cd '/Users/a/New project/market-xray' || exit 1");
  assert.equal(lines[2], "'/opt/no'\\''de/bin/node' 'adapters/kite/morning.js' '--test-notify'");
});

test('KITE-45 reminder texts carry no link, key or token', () => {
  for (const [name, value] of Object.entries(MESSAGES)) {
    const text = typeof value === 'function' ? value('11:00') : value;
    assert.doesNotMatch(text, /https?:|api_key|access_token|secret/i, name);
    assert.ok(text.length <= 200, `${name} fits a phone notification`);
  }
});

test('KITE-48 the morning refresh waits for 09:00 IST, the earliest the day\'s lists can be dated without Last-Modified', () => {
  assert.equal(msUntilListsReady(ist('2026-10-14T07:45:00')), 75 * 60000);
  assert.equal(msUntilListsReady(ist('2026-10-14T08:59:00')), 60000);
  assert.equal(msUntilListsReady(ist('2026-10-14T09:00:00')), 0);
  assert.equal(msUntilListsReady(ist('2026-10-14T13:05:00')), 0);
  // The wait ends exactly where the list validity rule (MASTER, D08) starts to date a list by its retrieval.
  for (const start of ['2026-10-14T07:45:00', '2026-10-14T08:59:30']) {
    const readyMs = ist(start) + msUntilListsReady(ist(start));
    assert.deepEqual(listValidity({ retrievedAt: new Date(readyMs).toISOString(), lastModified: null }), { validFor: '2026-10-14', basis: 'retrieved-after-0900' });
    assert.throws(() => listValidity({ retrievedAt: new Date(readyMs - 60000).toISOString(), lastModified: null }), (error) => error.code === 'snapshot_date');
  }
});

test('KITE-49 the reminder texts name the deadline the helper really waits for', () => {
  assert.deepEqual(loginDeadline(ist('2026-10-14T07:45:00')), { waitMs: 3.25 * 3600000, text: '11:00' });
  assert.deepEqual(loginDeadline(ist('2026-10-14T11:40:00')), { waitMs: MIN_WAIT_MS, text: '12:10' }, 'a late run (the Mac was asleep at 07:45)');
  assert.equal(loginDeadline(ist('2026-10-14T13:05:20')).text, '13:35');
  assert.equal(MESSAGES.waiting('12:10'), 'Kite login is waiting on your Mac. The login page is open in your browser; log in there by 12:10 IST.');
  assert.match(MESSAGES.phoneWaiting('12:10'), /by 12:10 IST\.$/);
  assert.equal(MESSAGES.timeout('12:10'), 'Kite login was not completed by 12:10 IST. Run npm run kite:login when you are at the Mac.');
});

test('KITE-50 the morning refresh runs bars and the scan from 08:02 IST, the lists, the universe and history from 09:00, then the Calls tab from 09:35, after the 09:30 entries, with the store from the command file', () => {
  const hm = (t) => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;
  assert.deepEqual(REFRESH_STEPS.map((s) => [s.name, hm(s.at), s.args.join(' ')]), [
    ['bars', '08:02', 'adapters/kite/daily-bars.js'],
    ['scan', '08:02', 'jobs/scan.js'],
    ['instruments', '09:00', 'adapters/kite/instruments.js'],
    ['universe', '09:00', 'adapters/kite/build-universe.js'],
    ['history', '09:00', 'jobs/history.js --universe'],
    ['calls', '09:35', 'jobs/calls.js'],
  ]);
  for (const step of REFRESH_STEPS) assert.ok(existsSync(new URL(`../${step.args[0]}`, import.meta.url)), `${step.name} runs a script that exists`);
  const lines = commandFileText({ node: '/usr/local/bin/node', repoDir: '/Users/a/code/market-xray', store: 'supabase' }).split('\n');
  assert.deepEqual(lines.slice(1, 4), ["cd '/Users/a/code/market-xray' || exit 1", "export MX_STORE='supabase'", "'/usr/local/bin/node' 'adapters/kite/morning.js'"]);
});
