// Supabase settings for Market X-Ray's private storage. Only the one project is
// accepted, only the server-side secret key reaches data, and the publishable
// key is kept for the optional anon probe in storage:check. Keys are
// non-enumerable on the loaded config, so logging or serialising it shows none.
import { AdapterError } from '../errors.js';
import { envFilePath, readEnvFile } from '../secrets/env-file.js';

export const SUPABASE_PROJECT_REF = 'zvxgvakamywpuqpwxjij';
export const SUPABASE_URL_FIXED = `https://${SUPABASE_PROJECT_REF}.supabase.co`;
export const SCHEMA = 'market_xray';

const SECRET_SHAPE = /^sb_secret_[A-Za-z0-9_-]{20,200}$/;
const PUBLISHABLE_SHAPE = /^sb_publishable_[A-Za-z0-9_-]{20,200}$/;

/**
 * @typedef {{ ok: true, value: string } | { ok: false, problem: string }} Checked
 */

/** The project URL, with one trailing '/' allowed. A problem never quotes the input. @returns {Checked} */
export function checkSupabaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return { ok: false, problem: 'SUPABASE_URL is empty' };
  const text = value.endsWith('/') ? value.slice(0, -1) : value;
  if (text !== SUPABASE_URL_FIXED) {
    return { ok: false, problem: `SUPABASE_URL must be exactly ${SUPABASE_URL_FIXED}, the Market X-Ray project; another host is never contacted` };
  }
  return { ok: true, value: text };
}

/** The server-side secret key (sb_secret_…). A problem never quotes the input. @returns {Checked} */
export function checkSupabaseSecret(value) {
  if (typeof value !== 'string' || value === '') return { ok: false, problem: 'the secret key is empty' };
  if (value.startsWith('sb_publishable_')) {
    return { ok: false, problem: 'that is the publishable key; it is public by design and cannot be used to store data. Use the secret key (sb_secret_…) from Settings > API Keys' };
  }
  if (value.startsWith('eyJ')) return { ok: false, problem: 'legacy JWT keys are not accepted; create a secret key in Settings > API Keys' };
  if (!SECRET_SHAPE.test(value)) {
    return { ok: false, problem: 'a secret key is sb_secret_ followed by 20 to 200 letters, digits, _ or -; copy it again from Settings > API Keys' };
  }
  return { ok: true, value };
}

/** The publishable key (sb_publishable_…), used only to prove anon access is blocked. @returns {Checked} */
export function checkPublishable(value) {
  if (typeof value !== 'string' || value === '') return { ok: false, problem: 'the publishable key is empty' };
  if (value.startsWith('sb_secret_')) return { ok: false, problem: 'that is the secret key; SUPABASE_PUBLISHABLE_KEY must hold the publishable key (sb_publishable_…)' };
  if (!PUBLISHABLE_SHAPE.test(value)) return { ok: false, problem: 'a publishable key is sb_publishable_ followed by 20 to 200 letters, digits, _ or -' };
  return { ok: true, value };
}

/**
 * @typedef {Readonly<{ url: string, host: string, projectRef: string, schema: string, file: string, hasPublishable: boolean,
 *   secretKey: string, publishableKey: string | null }>} SupabaseConfig
 */

/**
 * Load the Supabase settings. Environment variables override the private file.
 * secretKey and publishableKey are non-enumerable.
 * @returns {SupabaseConfig}
 */
export function loadSupabaseConfig(env = process.env) {
  const file = envFilePath('supabase', env);
  const fromFile = readEnvFile('supabase', env);
  const pick = (key) => {
    const fromEnv = typeof env[key] === 'string' ? env[key].trim() : '';
    return fromEnv !== '' ? fromEnv : String(fromFile[key] ?? '').trim();
  };
  const secret = pick('SUPABASE_SECRET_KEY');
  const publishable = pick('SUPABASE_PUBLISHABLE_KEY');
  const secrets = [secret, publishable];
  const missing = (key) => new AdapterError({
    code: 'config_missing', area: 'Supabase settings', problem: `${key} is not set in ${file} or the environment`,
    hint: 'Run npm run secret:set -- supabase in a terminal.', secrets,
  });
  const invalid = (key, problem) => new AdapterError({
    code: 'config_invalid', area: 'Supabase settings', problem: `${key}: ${problem}`,
    hint: `Fix ${key} in ${file}, or run npm run secret:set -- supabase.`, secrets,
  });
  const urlText = pick('SUPABASE_URL');
  if (urlText === '') throw missing('SUPABASE_URL');
  const url = checkSupabaseUrl(urlText);
  if (!url.ok) throw invalid('SUPABASE_URL', url.problem);
  if (secret === '') throw missing('SUPABASE_SECRET_KEY');
  const checkedSecret = checkSupabaseSecret(secret);
  if (!checkedSecret.ok) throw invalid('SUPABASE_SECRET_KEY', checkedSecret.problem);
  if (publishable !== '') {
    const checkedPublishable = checkPublishable(publishable);
    if (!checkedPublishable.ok) throw invalid('SUPABASE_PUBLISHABLE_KEY', checkedPublishable.problem);
  }
  const config = {
    url: url.value, host: new URL(url.value).host, projectRef: SUPABASE_PROJECT_REF, schema: SCHEMA, file,
    hasPublishable: publishable !== '',
  };
  Object.defineProperty(config, 'secretKey', { value: secret, enumerable: false });
  Object.defineProperty(config, 'publishableKey', { value: publishable === '' ? null : publishable, enumerable: false });
  return Object.freeze(config);
}

/** True when loadSupabaseConfig would succeed. Never throws. */
export function isSupabaseConfigured(env = process.env) {
  try {
    loadSupabaseConfig(env);
    return true;
  } catch {
    return false;
  }
}
