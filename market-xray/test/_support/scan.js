// Static browser-portability scanner shared by the src/ and ui/ checks. A small
// fail-closed tokenizer strips comments, strings and templates (keeping template
// expressions), and rejects any regex literal using the previous-significant-token rule.
// Known limit: a slash right after `)` is read as division, so a regex written
// directly after `if (...)` would pass; review keeps src and ui free of that form.

/** src/ modules import only sibling modules. */
export const srcImport = (spec) => spec.startsWith('./') && spec.endsWith('.js') && !spec.slice(2).includes('/');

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
export function violations(src, file = 'input', { importOk = srcImport, importRule = './<file>.js' } = {}) {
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
    if (tok.value === 'Date' && t(k - 1).value === 'new' && t(k + 1).value !== '(') out.push(`${where}: new Date without arguments reads the clock`);
    if (tok.value === 'Date' && !afterDot && t(k + 1).value !== '(' && t(k + 1).value !== '.') out.push(`${where}: Date passed around as a value can read the clock out of sight`);
    if (tok.value === 'Math' && t(k + 1).value === '.' && t(k + 2).value === 'random') out.push(`${where}: Math.random() is not deterministic`);
    if (afterDot && LOCAL_TIME.has(tok.value)) out.push(`${where}: ${tok.value} depends on the local time zone or locale`);
    if (tok.value === 'import' && !afterDot) {
      if (t(k + 1).value === '(') { out.push(`${where}: dynamic import()`); continue; }
      if (t(k + 1).value === '.') { out.push(`${where}: import.meta`); continue; }
      let j = k + 1;
      while (j < tokens.length && !(t(j).type === 'string') && t(j).value !== ';') j += 1;
      const spec = t(j);
      if (spec.type !== 'string') { out.push(`${where}: import without a string specifier`); continue; }
      if (!importOk(spec.value)) out.push(`${spec.where}: import specifier "${spec.value}" must be ${importRule}`);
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
