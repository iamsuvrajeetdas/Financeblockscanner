#!/usr/bin/env node
// Save or rotate the Supabase secret key: npm run secret:set -- supabase
// The key is typed (or pasted) at a hidden prompt in a terminal, checked, and
// written to ~/.config/market-xray/supabase.env with mode 600. Only its length
// and an 8-hex fingerprint are printed. Other settings in the file are kept.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitize } from '../../src/errors.js';
import { AdapterError, redact } from '../errors.js';
import { SUPABASE_URL_FIXED, checkSupabaseSecret } from '../supabase/config.js';
import { envFilePath, fingerprint, parseEnv, writeEnvValues } from './env-file.js';
import { readValue } from './prompt.js';

export const SECRET_TARGETS = Object.freeze(['supabase']);
const TRIES = 3;

/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, input?: any, output?: { write(text: string): unknown },
 *   print?: (line: string) => void }} [options]
 * @returns {Promise<{ ok: true, target: string, file: string, saved: { key: string, length: number, fingerprint: string }[] }>}
 */
export async function main({ argv = process.argv.slice(2), env = process.env, input = process.stdin, output = process.stdout, print = console.log } = {}) {
  const args = argv.filter((a) => a !== '--');
  const target = args[0];
  if (args.length !== 1 || !SECRET_TARGETS.includes(target)) {
    // An argument is never echoed raw: someone may have passed the key itself.
    const named = target === undefined ? 'nothing' : `"${sanitize(redact(String(target)), 30)}"`;
    throw new Error(`secret:set target must be supabase (got ${named}). Usage: npm run secret:set -- supabase; the key is then typed at a hidden prompt, never as an argument.`);
  }
  const file = envFilePath('supabase', env);
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    const value = await readValue({ input, output, prompt: 'Paste the Supabase secret key (sb_secret_…) and press Enter; it is not shown: ', mask: true });
    const checked = checkSupabaseSecret(value);
    if (!checked.ok) {
      print(`Not saved: ${checked.problem} (${TRIES - attempt} tries left).`);
      continue;
    }
    const current = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
    const values = { SUPABASE_SECRET_KEY: value };
    const addUrl = !current.SUPABASE_URL;
    if (addUrl) values.SUPABASE_URL = SUPABASE_URL_FIXED;
    writeEnvValues('supabase', values, env);
    const saved = [{ key: 'SUPABASE_SECRET_KEY', length: value.length, fingerprint: fingerprint(value) }];
    print(`Saved SUPABASE_SECRET_KEY (${value.length} characters, fingerprint ${saved[0].fingerprint}) to ${file} (mode 600). The value was not printed.`);
    if (addUrl) print(`Also saved SUPABASE_URL=${SUPABASE_URL_FIXED}.`);
    return { ok: true, target, file, saved };
  }
  throw new AdapterError({
    code: 'config_invalid', area: 'secret:set', problem: `no valid secret key after ${TRIES} tries; nothing was saved`,
    hint: 'Copy the secret key from Supabase Settings > API Keys and run npm run secret:set -- supabase again.',
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
