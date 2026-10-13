// The hello-world path: `npm run demo` must keep working and stay honest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';

test('DEMO-1 the demo prints every fixture as Demo data and never prints Live', () => {
  const script = fileURLToPath(new URL('../examples/print-fixtures.js', import.meta.url));
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env } });
  assert.match(out, /^Market X-Ray demo · synthetic fixtures · as of 2026-10-09T10:45:00\+05:30/);
  assert.doesNotMatch(out, /\bLive\b/);
  const statuses = out.split('\n').filter((l) => l.trim().startsWith('['));
  assert.ok(statuses.length >= 30, `expected a status per fixture, got ${statuses.length}`);
  for (const s of statuses) assert.match(s.trim(), /^\[Demo data/, s);
  assert.match(out, /Visible · 24,000 shares · as of 10:44:50/);
  assert.match(out, /Reported · Example Growth Fund \(synthetic\) · 07 Oct 2026 · published same day/);
  assert.match(out, /fx-setup-hindalco-buying: buying · primary ₹686\.40 \(book, observation\)/);
  assert.match(out, /fx-setup-tatasteel-selling: selling · primary ₹161\.70 \(execution, historical\)/);
  const history = out.slice(out.indexOf('Past comparisons (synthetic demo history)'));
  assert.ok(history.length > 0 && out.includes('Past comparisons (synthetic demo history)'), 'the demo prints the demo history');
  for (const symbol of Object.keys(FIXTURE_HISTORY)) assert.match(history, new RegExp(`^${symbol} +\\[Demo data · `, 'm'), symbol);
  assert.match(history, /^HINDALCO +\[Demo data · Daily comparison · based on 08 Oct 2026\]$/m);
  assert.match(history, /Last 5 · Median change: \+1 trading day /);
  assert.match(history, /Unavailable · baseline missing/);
});
