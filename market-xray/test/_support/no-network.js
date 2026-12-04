// Import first in every storage, secret and job test file:
//   import './_support/no-network.js';
// It points the private settings folder and the local store at fresh temporary
// folders and replaces globalThis.fetch with a function that throws, so no test
// can read real settings or reach any host. Every folder made here, or through
// testTempDir, is removed when the process exits.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'mx-test-'));
const configDir = join(root, 'config');
const storeDir = join(root, 'store');
const nseStoreDir = join(root, 'store-nse');
mkdirSync(configDir, { mode: 0o700 });
mkdirSync(storeDir, { mode: 0o700 });
mkdirSync(nseStoreDir, { mode: 0o700 });
process.env.MARKET_XRAY_CONFIG_DIR = configDir;
process.env.MX_STORE_DIR = storeDir;
process.env.MX_NSE_STORE_DIR = nseStoreDir;
delete process.env.MX_STORE;

export const NETWORK_DISABLED = 'network disabled in tests';

globalThis.fetch = function fetchDisabled() {
  throw new Error(NETWORK_DISABLED);
};

process.on('exit', () => {
  rmSync(root, { recursive: true, force: true });
});

export const TEST_CONFIG_DIR = configDir;
export const TEST_STORE_DIR = storeDir;

/** A fresh temporary folder inside this process's test root (removed on exit). */
export function testTempDir(prefix = 'tmp-') {
  return mkdtempSync(join(root, prefix));
}
