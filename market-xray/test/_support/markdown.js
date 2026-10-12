// Minimal Markdown table reader for the drift test. Cells split on unescaped
// pipes; "\|" inside a cell is a literal pipe. A row whose cell count differs
// from its header throws, which catches an unescaped pipe.
import { readFileSync } from 'node:fs';

export function readDoc(name) {
  return readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
}

function splitRow(line) {
  const cells = [];
  let cell = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') { cell += '|'; i += 1; continue; }
    if (ch === '|') { cells.push(cell); cell = ''; continue; }
    cell += ch;
  }
  cells.push(cell);
  // Leading and trailing pipes leave empty edge cells.
  return cells.slice(1, -1).map((c) => c.trim());
}

/** The first table under the heading whose text starts with `heading`. */
export function tableUnder(doc, heading, docName = 'document') {
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => /^#{2,3} /.test(l) && l.replace(/^#+ /, '').startsWith(heading));
  if (start === -1) throw new Error(`${docName}: no heading starting "${heading}"`);
  let i = start + 1;
  while (i < lines.length && !lines[i].startsWith('|')) {
    if (/^#{1,3} /.test(lines[i])) throw new Error(`${docName}: no table under "${heading}"`);
    i += 1;
  }
  const header = splitRow(lines[i]);
  const rows = [];
  for (i += 2; i < lines.length && lines[i].startsWith('|'); i += 1) {
    const cells = splitRow(lines[i]);
    if (cells.length !== header.length) {
      throw new Error(`${docName} "${heading}" line ${i + 1}: ${cells.length} cells, header has ${header.length} (unescaped pipe?)`);
    }
    rows.push(Object.fromEntries(header.map((h, k) => [h, cells[k]])));
  }
  return { header, rows };
}

/** Backticked names in a cell: "`a`, `b`" -> ["a", "b"]. */
export function ticks(cell) {
  return [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

/** "`Kind`" -> "Kind", or null when the cell is not exactly one backticked name. */
export function exactTick(cell) {
  const m = /^`([^`]+)`$/.exec(cell);
  return m ? m[1] : null;
}
