#!/usr/bin/env node
// One-time acknowledgement of the Kite storage caveat, typed by the user in a
// terminal: npm run storage:ack. It records the date, the first 8 hex of the
// caveat's SHA-256 and the Supabase region the user reads off the dashboard in
// ~/.config/market-xray/storage.env (mode 600). Only the file counts: an
// environment variable cannot acknowledge on the user's behalf. A region that is
// not Indian, or unknown ('-'), is a warning (region_not_india), not a refusal.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { istDate, parseDate } from '../../src/time.js';
import { ADAPTER_ERROR_CODES, AdapterError } from '../errors.js';
import { readEnvFile, writeEnvValues } from '../secrets/env-file.js';
import { readLine } from '../secrets/prompt.js';

export const INDIA_REGIONS = Object.freeze(['ap-south-1']);
export const ACK_PHRASE = 'I ACCEPT THE KITE STORAGE CAVEAT';
export const UNKNOWN_REGION = '-';

export const CAVEAT_TEXT = [
  "Kite Connect's terms bar using API content to 'Scrape, build databases, or otherwise create permanent copies'",
  "without Zerodha's permission, limit use of the content to India, and bar passing it to third parties.",
  'A hosted Supabase project is a third-party processor; the local store (--store local) keeps the data on this computer instead.',
  'Market X-Ray keeps only daily bars of the F&O stock universe, the daily universe snapshots, a run log and computed history,',
  'privately (row-level security, server-side secret key only) and deletably (npm run storage:purge -- --yes).',
  "Written permission from Zerodha is not held. Acknowledging records that you accept this for your own private use.",
].join(' ');

const REGION_SHAPE = /^[a-z]{2}(-[a-z]+)+-[0-9]{1,2}$/;
const TRIES = 3;

/** The first 8 hex characters of the SHA-256 of CAVEAT_TEXT. A changed caveat needs a new acknowledgement. */
export function caveatHash() {
  return createHash('sha256').update(CAVEAT_TEXT).digest('hex').slice(0, 8);
}

/** True when the recorded region is an Indian region. */
export function isIndianRegion(region) {
  return INDIA_REGIONS.includes(region);
}

/** The warning line for a region that is not recorded as Indian (amendment A1: reported, never refused). */
export function regionWarning(region) {
  const what = region === UNKNOWN_REGION || !region ? 'the Supabase project region is not recorded' : `the Supabase project region ${region} is not an Indian region`;
  return `Warning: region_not_india · ${what} (expected ${INDIA_REGIONS.join(' or ')}). Kite content is licensed for use in India only; `
    + 'the Supabase store still works and reports this on every run, and --store local keeps the data on this computer. See SPEC.md#adp-region_not_india';
}

/** Warnings for a recorded region, as [{code, text}]. */
export function regionWarnings(region) {
  return isIndianRegion(region) ? [] : [Object.freeze({ code: 'region_not_india', text: regionWarning(region) })];
}

/**
 * Read the acknowledgement from storage.env. A missing setting, a malformed one
 * or one made for a different caveat text is not ok. A missing region reads '-'.
 * @returns {{ ok: true, date: string, caveatHash: string, region: string } | { ok: false, reason: string }}
 */
export function readStorageAck(env = process.env) {
  const values = readEnvFile('storage', env);
  const ack = String(values.MX_KITE_STORAGE_ACK ?? '').trim();
  if (ack === '') return { ok: false, reason: 'the Kite storage caveat has not been acknowledged: run npm run storage:ack yourself in a terminal' };
  const m = /^([0-9]{4}-[0-9]{2}-[0-9]{2}) ([0-9a-f]{8})$/.exec(ack);
  let dateOk = false;
  if (m) { try { parseDate(m[1]); dateOk = true; } catch { dateOk = false; } }
  if (!m || !dateOk) return { ok: false, reason: 'MX_KITE_STORAGE_ACK is malformed: run npm run storage:ack again' };
  if (m[2] !== caveatHash()) return { ok: false, reason: 'the storage caveat changed since it was acknowledged: read it again with npm run storage:ack' };
  const region = String(values.MX_SUPABASE_REGION ?? '').trim() || UNKNOWN_REGION;
  return { ok: true, date: m[1], caveatHash: m[2], region };
}

/** Break the caveat into lines of at most `width` characters for the terminal. */
function wrap(text, width = 88) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line !== '' && line.length + 1 + word.length > width) { lines.push(line); line = word; } else line = line === '' ? word : `${line} ${word}`;
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * Interactive acknowledgement. Requires a terminal; the phrase must be typed
 * exactly (3 tries), then the region (3 tries).
 * @returns {Promise<{ ok: true, file: string, date: string, caveatHash: string, region: string }>}
 */
export async function main({ env = process.env, input = process.stdin, output = process.stdout, print = console.log, now = Date.now } = {}) {
  if (!input || input.isTTY !== true) {
    throw new AdapterError({ code: 'not_a_terminal', area: 'storage:ack', problem: 'standard input is not an interactive terminal', hint: 'Run npm run storage:ack yourself in a terminal window.' });
  }
  print('Kite storage caveat');
  for (const line of wrap(CAVEAT_TEXT)) print(`  ${line}`);
  print(`(caveat ${caveatHash()})`);
  let accepted = false;
  for (let attempt = 1; attempt <= TRIES && !accepted; attempt += 1) {
    const typed = await readLine({ input, output, prompt: `Type exactly "${ACK_PHRASE}" to acknowledge: ` });
    if (typed === ACK_PHRASE) accepted = true;
    else print(`That is not the phrase; nothing was recorded (${TRIES - attempt} tries left).`);
  }
  if (!accepted) throw new AdapterError({ code: 'cancelled', area: 'storage:ack', problem: `the phrase was not typed in ${TRIES} tries; nothing was recorded`, hint: ADAPTER_ERROR_CODES.cancelled });
  let region = null;
  for (let attempt = 1; attempt <= TRIES && region === null; attempt += 1) {
    const typed = await readLine({ input, output, prompt: 'Supabase region from Settings > General (for example ap-south-1), or - if unknown or local only: ' });
    if (typed === UNKNOWN_REGION || REGION_SHAPE.test(typed)) region = typed;
    else print(`A region looks like ap-south-1; type - if you do not know it (${TRIES - attempt} tries left).`);
  }
  if (region === null) throw new AdapterError({ code: 'cancelled', area: 'storage:ack', problem: `no region was given in ${TRIES} tries; nothing was recorded`, hint: ADAPTER_ERROR_CODES.cancelled });
  const date = istDate(now());
  const hash = caveatHash();
  const { file } = writeEnvValues('storage', { MX_KITE_STORAGE_ACK: `${date} ${hash}`, MX_SUPABASE_REGION: region }, env);
  print(`Recorded the acknowledgement (${date}, caveat ${hash}) and region ${region} in ${file} (mode 600).`);
  for (const warning of regionWarnings(region)) print(warning.text);
  return { ok: true, file, date, caveatHash: hash, region };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
