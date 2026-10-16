// Static checks over ui/: DOM safety, the page's Content-Security-Policy, the loading
// skeleton, local fonts, and that interface copy never holds evidence wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { scan, violations } from './_support/scan.js';
import { LABELS, TAGS, MISSING_LABELS, STATUS, TEXT } from '../src/text.js';
import { COPY } from '../ui/copy.js';
import { LIVE_COPY } from '../ui/live-copy.js';

const UI = new URL('../ui/', import.meta.url);
const read = (file) => readFileSync(new URL(file, UI), 'utf8');
const JS_FILES = readdirSync(UI).filter((f) => f.endsWith('.js')).sort();

/** ui/ modules import siblings or src/ modules only. */
const uiImport = (spec) => (spec.startsWith('./') && !spec.slice(2).includes('/') && spec.endsWith('.js'))
  || (spec.startsWith('../src/') && !spec.slice(7).includes('/') && spec.endsWith('.js'));

const HTML_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'DOMParser', 'createContextualFragment', 'srcdoc', 'eval', 'setTimeout', 'setInterval', 'execScript', 'performance',
  'setHTMLUnsafe', 'parseHTMLUnsafe', 'setAttributeNS']);

/** DOM-safety violations in one ui/ JavaScript file. */
function domViolations(src, file) {
  const { tokens } = scan(src, file);
  const out = [];
  const t = (k) => tokens[k] ?? { type: 'eof', value: '' };
  for (let k = 0; k < tokens.length; k += 1) {
    const tok = tokens[k];
    if (tok.type === 'string' && tok.value.toLowerCase().includes('javascript:')) out.push(`${tok.where}: javascript: URL`);
    if ((tok.type === 'string' || tok.type === 'template') && tok.value.includes('HTML')) out.push(`${tok.where}: a string naming an HTML sink`);
    if (tok.type === 'string' && tok.value.toLowerCase() === 'href') out.push(`${tok.where}: href set by name; set it only through the one link function`);
    if (tok.type !== 'ident') continue;
    if (HTML_SINKS.has(tok.value)) out.push(`${tok.where}: ${tok.value} can parse or run text as code`);
    if ((tok.value === 'write' || tok.value === 'writeln') && t(k - 1).value === '.') out.push(`${tok.where}: .${tok.value}() on any object, since document may be aliased`);
    if (tok.value === 'assign' && t(k - 1).value === '.' && t(k - 2).value === 'Object') out.push(`${tok.where}: Object.assign can set properties such as href out of sight`);
    if (tok.value === 'Function' && t(k - 1).value !== '.') out.push(`${tok.where}: Function constructor`);
    if (tok.value === 'setAttribute' && t(k + 1).value === '(') {
      const name = t(k + 2);
      if (name.type !== 'string') out.push(`${tok.where}: setAttribute with a computed attribute name`);
      else if (name.value.toLowerCase().startsWith('on') || ['style', 'href', 'src', 'srcdoc'].includes(name.value.toLowerCase())) out.push(`${tok.where}: setAttribute('${name.value}')`);
    }
  }
  return out;
}

test('UI-20 every ui/ script follows the portability rules, importing only siblings and src/ modules', () => {
  assert.deepEqual(JS_FILES, ['board.js', 'boot.js', 'copy.js', 'history-render.js', 'live-boot.js', 'live-chart.js', 'live-copy.js', 'live-main.js', 'live-model.js', 'live-render.js',
    'main.js', 'model.js', 'render.js', 'sections.js']);
  for (const file of JS_FILES) {
    const found = violations(read(file), `ui/${file}`, { importOk: uiImport, importRule: './<file>.js or ../src/<file>.js' });
    assert.deepEqual(found, [], found.join('\n'));
  }
  assert.ok(violations("import { x } from '../probe/map.js';", 'x.js', { importOk: uiImport }).length > 0, 'probe imports are refused');
  assert.ok(violations("import { x } from '../src/sub/a.js';", 'x.js', { importOk: uiImport }).length > 0, 'nested src paths are refused');
});

test('UI-21 ui/ scripts never parse text as HTML or code', () => {
  const bad = {
    innerHTML: 'el.innerHTML = s;',
    outerHTML: 'el.outerHTML = s;',
    insertAdjacentHTML: "el.insertAdjacentHTML('beforeend', s);",
    'document.write': 'document.write(s);',
    DOMParser: 'new DOMParser();',
    eval: 'eval(s);',
    'Function constructor': "new Function('return 1');",
    'string timer': "setTimeout('x()', 1);",
    'event attribute': "el.setAttribute('onclick', s);",
    'style attribute': "el.setAttribute('style', s);",
    'computed attribute': 'el.setAttribute(name, s);',
    'javascript URL': "a.href = 'javascript:alert(1)';",
    'computed sink name': "el['inner' + 'HTML'] = s;",
    'timing clock': 'const t = performance.now();',
    'aliased document.write': 'const doc = document; doc.write(s);',
    setHTMLUnsafe: 'el.setHTMLUnsafe(s);',
    parseHTMLUnsafe: 'Document.parseHTMLUnsafe(s);',
    'href by bracket': "a['href'] = u;",
    'href by Object.assign': 'Object.assign(a, { href: u });',
    setAttributeNS: "a.setAttributeNS(null, 'href', u);",
  };
  for (const [name, code] of Object.entries(bad)) assert.ok(domViolations(code, 'x.js').length > 0, `should reject: ${name}`);
  assert.deepEqual(domViolations("el.textContent = s; el.setAttribute('aria-hidden', 'true'); const f = obj.Function;", 'x.js'), []);
  for (const file of JS_FILES) {
    const found = domViolations(read(file), `ui/${file}`);
    assert.deepEqual(found, [], found.join('\n'));
  }
});

test('UI-22 links are set in one place, and only the entry point loads fixtures', () => {
  const hrefs = [];
  for (const file of JS_FILES) {
    const { tokens } = scan(read(file), `ui/${file}`);
    tokens.forEach((tok, k) => {
      if (tok.type === 'ident' && tok.value === 'href' && tokens[k - 1]?.value === '.' && tokens[k + 1]?.value === '=') hrefs.push(`${file} ${tok.where}`);
    });
    const imports = [...read(file).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    if (file !== 'main.js') {
      assert.ok(!imports.includes('../src/fixtures.js'), `${file} must not import fixtures`);
      assert.ok(!imports.includes('../src/history-fixtures.js'), `${file} must not import history fixtures`);
      const named = tokens.filter((tok) => tok.type === 'ident' && (tok.value === 'SOURCE_REGISTRY' || tok.value.startsWith('FIXTURE_')));
      assert.deepEqual(named.map((tok) => tok.where), [], `${file} must take the registry and time as input`);
    }
  }
  assert.equal(hrefs.length, 1, hrefs.join(', '));
  assert.match(hrefs[0], /^render\.js /);
  assert.match(read('render.js'), /function linkNode\(doc, link\) \{\n {2}if \(link\.open && link\.href\) \{\n {4}const a = el\(doc, 'a', '', link\.text\);\n {4}a\.href = link\.href;/);
});

test('UI-23 index.html has a strict CSP, no inline code and no external URL', () => {
  const html = read('index.html');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(csp, 'CSP meta tag');
  const directives = new Map(csp[1].split(';').map((d) => d.trim().split(' ')).map(([name, ...values]) => [name, values.join(' ')]));
  assert.deepEqual(Object.fromEntries(directives), {
    'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'font-src': "'self'", 'img-src': "'self'",
    'connect-src': "'none'", 'base-uri': "'none'", 'form-action': "'none'",
    'require-trusted-types-for': "'script'", 'trusted-types': "'none'",
  });
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'), 'the CSP comes before anything it governs');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.deepEqual(scripts.map((m) => m[1].trim()), ['src="boot.js" defer', 'type="module" src="main.js"'], 'boot.js and the module entry point only');
  assert.doesNotMatch(html, /<form\b/i, 'no form to submit');
  assert.ok(existsSync(new URL('icon.svg', UI)), 'a local icon, so no favicon request is blocked');
  for (const m of scripts) assert.equal(m[2].trim(), '', 'no inline script body');
  assert.doesNotMatch(html, /<style\b/i, 'no inline style element');
  assert.doesNotMatch(html, /\sstyle=/i, 'no style attributes');
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /(https?:)?\/\/[a-z0-9]/i, 'no external or protocol-relative URL');
  assert.match(html, /<html lang="en-IN">/);
});

test('UI-24 the loading skeleton holds no prices, counts or digits', () => {
  const html = read('index.html');
  const body = html.slice(html.indexOf('<body>'), html.indexOf('</body>'));
  const visible = body.replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(visible, /[0-9₹]/, 'no digit or rupee sign before the model renders');
  const skeletons = body.match(/class="row skeleton" aria-hidden="true"/g) ?? [];
  assert.equal(skeletons.length, 6, 'three skeleton rows per side');
  assert.match(body, /id="page"[^>]*aria-busy="true"/);
  assert.match(body, /id="search-input"[^>]*disabled/, 'search waits for the model');
});

test('UI-25 styles load only local fonts that exist, with their licences', () => {
  const css = read('styles.css');
  assert.doesNotMatch(css, /@import/);
  const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 5);
  for (const url of urls) {
    assert.match(url, /^fonts\/[a-z0-9-]+\.ttf$/, url);
    assert.ok(existsSync(new URL(url, UI)), `${url} exists`);
  }
  for (const licence of ['Archivo-LICENSE.txt', 'IBM-Plex-Mono-LICENSE.txt', 'Barlow-Condensed-LICENSE.txt']) {
    assert.ok(existsSync(new URL(`fonts/${licence}`, UI)), licence);
  }
  // Text sizes are in rem so text zoom reflows the layout, and no price or evidence text is cut off.
  assert.doesNotMatch(css, /font(-size)?:[^;]*\d+px/, 'no pixel font sizes');
  assert.doesNotMatch(css, /text-overflow|line-clamp|white-space:\s*nowrap/, 'nothing is truncated');
});

test('UI-26 interface copy holds no evidence wording', () => {
  const evidenceWords = [...Object.values(LABELS), ...Object.values(TAGS), ...Object.values(MISSING_LABELS), ...Object.values(STATUS), ...Object.values(TEXT)];
  const strings = [];
  const walk = (value) => {
    if (typeof value === 'string') strings.push(value);
    else if (typeof value === 'function') strings.push(String(value(7, 5)));
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(COPY);
  const copyCount = strings.length;
  walk(LIVE_COPY);
  assert.ok(copyCount > 30);
  assert.ok(strings.length - copyCount > 20, 'LIVE_COPY is walked too');
  for (const s of strings) {
    for (const word of evidenceWords) assert.ok(!s.includes(word), `copy.js "${s}" contains evidence wording "${word}"; take it from src/text.js`);
    assert.doesNotMatch(s, /institutional/i, `copy.js "${s}"`);
  }
});
