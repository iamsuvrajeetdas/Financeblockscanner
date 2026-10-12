// Static browser-portability checks over src/. The scanner lives in
// test/_support/scan.js so the ui/ checks apply the same rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { scan, violations } from './_support/scan.js';

const SRC = new URL('../src/', import.meta.url);
const FILES = readdirSync(SRC).filter((f) => f.endsWith('.js')).sort();

test('PORT-1 the scanner catches what it must and allows what it should', () => {
  const bad = {
    'regex literal': 'const r = /ab+c/;',
    'regex after return': 'function f() { return /x/; }',
    'dynamic import': 'const m = import("./a.js");',
    'bare specifier': "import { x } from 'lodash';",
    'node specifier': "import { readFileSync } from 'node:fs';",
    'parent path': "import { x } from '../a.js';",
    're-export bare': "export { x } from 'pkg';",
    're-export star bare': "export * from 'pkg';",
    'process global': 'const e = process.env;',
    'require in template expression': 'const s = `${require("fs")}`;',
    'regex in template expression': 'const s = `a ${/x/.test(y)}`;',
    'Date.now': 'const t = Date.now();',
    'argument-less new Date': 'const d = new Date();',
    'Date call': 'const s = Date();',
    'local getter': 'const h = d.getHours();',
    'locale format': 'const s = n.toLocaleString();',
    'Intl': 'const f = new Intl.DateTimeFormat();',
    'Math.random': 'const r = Math.random();',
    'new Date without parentheses': 'const d = new Date;',
    'Date aliased': 'const D = Date; const d = new D();',
    'unterminated string': "const s = 'oops;\n",
  };
  for (const [name, code] of Object.entries(bad)) assert.ok(violations(code).length > 0, `should reject: ${name}`);
  const good = {
    division: 'const a = b / c; const d = (e) / 2; const f = g[0] / h;',
    'words in strings and comments': "// process require Date.now()\nconst s = 'process require /x/';\n/* new Date() */",
    'template text': 'const s = `a / b ${x / 2} new Date() text`;',
    'nested template braces': 'const s = `${fn({ a: 1 })} and ${`${y}`}`;',
    'Date with an argument': 'const d = new Date(ms); const u = Date.UTC(2026, 0, 1); const y = d.getUTCFullYear();',
    'property named like a global': 'const x = obj.process;',
    'relative import and re-export': "import { a } from './a.js';\nexport { b } from './b.js';",
    'object key named from in an export': "export const x = Object.freeze({ a: [{ from: '2025-01-01' }] });",
  };
  for (const [name, code] of Object.entries(good)) assert.deepEqual(violations(code), [], `should allow: ${name}`);
  assert.match(violations('x = {} / 2;')[0], /wrap the left side in parentheses/);
  assert.match(violations('const r = /x/;', 'src/a.js')[0], /^src\/a\.js:1:11: /);
});

test('PORT-2 every src file passes the portability rules', () => {
  assert.ok(FILES.length >= 10, 'expected the src modules');
  for (const file of FILES) {
    const found = violations(readFileSync(new URL(file, SRC), 'utf8'), `src/${file}`);
    assert.deepEqual(found, [], found.join('\n'));
  }
});

test('PORT-3 src/index.js only re-exports from ./ modules', () => {
  const text = readFileSync(new URL('index.js', SRC), 'utf8');
  const { tokens } = scan(text, 'src/index.js');
  const statements = tokens.filter((tok) => tok.type === 'ident' && (tok.value === 'export' || tok.value === 'import'));
  assert.ok(statements.length > 0);
  for (const s of statements) assert.equal(s.value, 'export', `${s.where}: index.js must only re-export`);
  assert.deepEqual(violations(text, 'src/index.js'), []);
});

test('PORT-4 the TZ setting took effect', () => {
  const expected = { UTC: 0, 'America/New_York': 300, 'America/St_Johns': 210 };
  const tz = process.env.TZ;
  assert.ok(tz in expected, `TZ is ${tz ?? 'unset'}; run npm test, which sets TZ for each pass`);
  assert.equal(new Date(0).getTimezoneOffset(), expected[tz], `TZ=${tz} did not change the local offset`);
});
