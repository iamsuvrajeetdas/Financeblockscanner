// Static import graphs from the scan() tokenizer: every `import ... from '<spec>'`,
// `import '<spec>'` and `export ... from '<spec>'`, followed through relative specifiers.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { scan } from './scan.js';

/** The import and re-export specifiers written in one source text. */
export function importSpecifiers(text, file = 'input') {
  const { tokens, errors } = scan(text, file);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  const t = (k) => tokens[k] ?? { type: 'eof', value: '' };
  const out = [];
  for (let k = 0; k < tokens.length; k += 1) {
    const tok = tokens[k];
    if (tok.type !== 'ident' || (t(k - 1).type === 'punct' && t(k - 1).value === '.')) continue;
    if (tok.value === 'import' && t(k + 1).value !== '(' && t(k + 1).value !== '.') {
      let j = k + 1;
      while (j < tokens.length && t(j).type !== 'string' && t(j).value !== ';') j += 1;
      if (t(j).type === 'string') out.push(t(j).value);
    }
    if (tok.value === 'export') {
      let j = k + 1;
      if (t(j).value === '{') {
        while (j < tokens.length && t(j).value !== '}') j += 1;
        j += 1;
      } else if (t(j).value === '*') {
        j = t(j + 1).value === 'as' ? j + 3 : j + 1;
      } else continue;
      if (t(j).type === 'ident' && t(j).value === 'from' && t(j + 1).type === 'string') out.push(t(j + 1).value);
    }
  }
  return out;
}

/**
 * The set of relative import specifiers reached from `file` (a URL or a path),
 * following every relative import transitively. Specifiers are kept as written,
 * so a src module's graph reads like { './errors.js', './time.js', ... }.
 */
export function importGraph(file) {
  const startUrl = file instanceof URL ? file : pathToFileURL(file);
  const reached = new Set();
  const seen = new Set([startUrl.href]);
  const queue = [startUrl];
  while (queue.length > 0) {
    const url = queue.shift();
    for (const spec of importSpecifiers(readFileSync(url, 'utf8'), url.pathname)) {
      if (!spec.startsWith('.')) continue;
      reached.add(spec);
      const target = new URL(spec, url);
      if (!seen.has(target.href)) {
        seen.add(target.href);
        queue.push(target);
      }
    }
  }
  return reached;
}
