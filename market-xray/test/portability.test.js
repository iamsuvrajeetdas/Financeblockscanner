// Static browser-portability checks over src/. A small fail-closed tokenizer
// strips comments, strings and templates (keeping template expressions), and
// rejects any regex literal using the previous-significant-token rule.
// Known limit: a slash right after `)` is read as division, so a regex written
// directly after `if (...)` would pass; review keeps src free of that form.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const BEFORE_EXPRESSION = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);
const BANNED_IDENTS = new Set(['process', 'Buffer', 'require', '__dirname', '__filename', 'Intl']);
const LOCAL_TIME = new Set(['getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'getMilliseconds', 'getYear',
  'getTimezoneOffset', 'setFullYear', 'setMonth', 'setDate', 'setHours', 'setMinutes', 'setSeconds', 'setMilliseconds',
  'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString', 'toDateString', 'toTimeString']);

/** Tokenize JavaScript source. Returns { tokens, errors }. */
export function scan(src, file = 'input') {
  const tokens = [];
  const errors = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const at = () => `${file}:${line}:${col}`;
  const advance = (n = 1) => {
    for (let k = 0; k < n; k += 1) {
      if (src[i] === '\n') { line += 1; col = 1; } else { col += 1; }
      i += 1;
    }
  };
  const push = (type, value, where) => tokens.push({ type, value, where });
  const prevSignificant = () => tokens[tokens.length - 1] ?? null;

  function readString(quote) {
    const where = at();
    let value = '';
    advance();
    while (i < src.length && src[i] !== quote) {
      if (src[i] === '\n') { errors.push(`${where}: unterminated string`); return false; }
      if (src[i] === '\\') { value += src[i + 1]; advance(2); continue; }
      value += src[i];
      advance();
    }
    if (i >= src.length) { errors.push(`${where}: unterminated string`); return false; }
    advance();
    push('string', value, where);
    return true;
  }

  function readTemplate() {
    const where = at();
    advance();
    let text = '';
    while (i < src.length) {
      if (src[i] === '\\') { text += src[i + 1]; advance(2); continue; }
      if (src[i] === '`') { advance(); push('template', text, where); return true; }
      if (src[i] === '$' && src[i + 1] === '{') {
        push('template', text, where);
        push('punct', '${', at());
        advance(2);
        text = '';
        if (!readCode(true)) return false;
        continue;
      }
      text += src[i];
      advance();
    }
    errors.push(`${where}: unterminated template`);
    return false;
  }

  // Reads code until end of input, or until the brace that closes a template expression.
  function readCode(inTemplate) {
    let depth = 0;
    while (i < src.length) {
      const ch = src[i];
      const next = src[i + 1];
      if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\r') { advance(); continue; }
      if (ch === '/' && next === '/') { while (i < src.length && src[i] !== '\n') advance(); continue; }
      if (ch === '/' && next === '*') {
        const where = at();
        const end = src.indexOf('*/', i + 2);
        if (end === -1) { errors.push(`${where}: unterminated comment`); return false; }
        advance(end + 2 - i);
        continue;
      }
      if (ch === '\'' || ch === '"') { if (!readString(ch)) return false; continue; }
      if (ch === '`') { if (!readTemplate()) return false; continue; }
      if (ch === '/') {
        const prev = prevSignificant();
        const division = prev !== null && (
          (prev.type === 'ident' && !BEFORE_EXPRESSION.has(prev.value))
          || prev.type === 'num' || prev.type === 'string' || prev.type === 'template'
          || (prev.type === 'punct' && (prev.value === ')' || prev.value === ']')));
        if (!division) {
          const hint = prev && prev.value === '}' ? ' If this slash is division, wrap the left side in parentheses.' : '';
          errors.push(`${at()}: regex literal; use new RegExp(...) in src/.${hint}`);
          return false;
        }
        push('punct', '/', at());
        advance();
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const where = at();
        let word = '';
        while (i < src.length && /[\w$]/.test(src[i])) { word += src[i]; advance(); }
        push('ident', word, where);
        continue;
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next ?? ''))) {
        const where = at();
        let num = '';
        while (i < src.length && /[\w.]/.test(src[i])) { num += src[i]; advance(); }
        push('num', num, where);
        continue;
      }
      if (inTemplate && ch === '{') depth += 1;
      if (inTemplate && ch === '}') {
        if (depth === 0) { advance(); return true; }
        depth -= 1;
      }
      push('punct', ch, at());
      advance();
    }
    if (inTemplate) { errors.push(`${file}: unterminated template expression`); return false; }
    return true;
  }

  readCode(false);
  return { tokens, errors };
}

/** Apply the portability rules to a token stream. Returns a list of violations. */
export function violations(src, file = 'input') {
  const { tokens, errors } = scan(src, file);
  const out = [...errors];
  const t = (k) => tokens[k] ?? { type: 'eof', value: '' };
  for (let k = 0; k < tokens.length; k += 1) {
    const tok = tokens[k];
    const where = tok.where;
    if (tok.type === 'string' && tok.value.startsWith('node:')) out.push(`${where}: node: specifier`);
    if (tok.type !== 'ident') continue;
    const afterDot = t(k - 1).value === '.' && t(k - 1).type === 'punct';
    if (BANNED_IDENTS.has(tok.value) && !afterDot) out.push(`${where}: ${tok.value} is not available in browsers`);
    if (tok.value === 'Date' && t(k + 1).value === '.' && t(k + 2).value === 'now') out.push(`${where}: Date.now() reads the clock`);
    if (tok.value === 'Date' && t(k + 1).value === '(' && t(k + 2).value === ')') out.push(`${where}: argument-less Date reads the clock`);
    if (tok.value === 'Date' && t(k + 1).value === '(' && t(k - 1).value !== 'new') out.push(`${where}: Date() called without new returns the current time`);
    if (tok.value === 'Math' && t(k + 1).value === '.' && t(k + 2).value === 'random') out.push(`${where}: Math.random() is not deterministic`);
    if (afterDot && LOCAL_TIME.has(tok.value)) out.push(`${where}: ${tok.value} depends on the local time zone or locale`);
    if (tok.value === 'import' && !afterDot) {
      if (t(k + 1).value === '(') { out.push(`${where}: dynamic import()`); continue; }
      if (t(k + 1).value === '.') { out.push(`${where}: import.meta`); continue; }
      let j = k + 1;
      while (j < tokens.length && !(t(j).type === 'string') && t(j).value !== ';') j += 1;
      const spec = t(j);
      if (spec.type !== 'string') { out.push(`${where}: import without a string specifier`); continue; }
      if (!spec.value.startsWith('./') || !spec.value.endsWith('.js')) out.push(`${spec.where}: import specifier "${spec.value}" must be ./<file>.js`);
      if (t(j + 1).value !== ';') out.push(`${spec.where}: one import per statement, ended by ;`);
    }
    if (tok.value === 'export' && !afterDot) {
      // Only `export { … } from '…'` and `export * [as x] from '…'` re-export.
      let j = -1;
      if (t(k + 1).value === '{') {
        j = k + 2;
        while (j < tokens.length && t(j).value !== '}') j += 1;
        j += 1;
      } else if (t(k + 1).value === '*') {
        j = t(k + 2).value === 'as' ? k + 4 : k + 2;
      }
      if (j !== -1 && t(j).type === 'ident' && t(j).value === 'from') {
        const spec = t(j + 1);
        if (spec.type !== 'string' || !spec.value.startsWith('./') || !spec.value.endsWith('.js')) {
          out.push(`${where}: re-export specifier "${spec.value}" must be ./<file>.js`);
        }
        if (t(j + 2).value !== ';') out.push(`${spec.where}: one re-export per statement, ended by ;`);
      }
    }
  }
  return out;
}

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
