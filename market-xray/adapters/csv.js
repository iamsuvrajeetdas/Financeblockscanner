// Minimal CSV reader for the adapters and the slice 1b probe. Handles quoted
// fields, doubled quotes, CRLF, LF or CR line ends, a UTF-8 byte-order mark, padded
// header names (NSE files often have " Client Name" or "Symbol ") and blank lines.
// Every row keeps the physical line it starts on, so reports point at the real line.
// Adapter code: it lives outside src/, imports nothing and never touches files.
// probe/csv.js re-exports it, so product adapters never import probe code.

/** Split CSV text into rows of raw string cells, each with its starting physical line. */
export function parseRowsWithLines(text) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let quoteLine = 1;
  const endRow = () => {
    row.push(cell);
    if (!(row.length === 1 && row[0].trim() === '')) rows.push({ cells: row, line: rowLine });
    row = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1; continue; }
      if (ch === '"') { quoted = false; continue; }
      if (ch === '\n' || (ch === '\r' && source[i + 1] !== '\n')) line += 1;
      cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === '') { quoted = true; quoteLine = line; cell = ''; continue; }
    if (ch === ',') { row.push(cell); cell = ''; continue; }
    if (ch === '\r' && source[i + 1] === '\n') continue;
    if (ch === '\n' || ch === '\r') { endRow(); line += 1; rowLine = line; continue; }
    cell += ch;
  }
  if (quoted) throw new Error(`CSV has an unterminated quoted field starting on line ${quoteLine}`);
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** Rows of cells only (kept for callers that do not need line numbers). */
export function parseRows(text) {
  return parseRowsWithLines(text).map((r) => r.cells);
}

/**
 * Parse CSV text into objects keyed by trimmed header names. Every row must have
 * the header's cell count; a mismatch names the physical line so a format change is
 * visible. `lines[i]` is the physical line of `records[i]`.
 */
export function parseCsv(text) {
  const rows = parseRowsWithLines(text);
  if (rows.length === 0) return { header: [], records: [], lines: [] };
  const header = rows[0].cells.map((h) => h.trim());
  const seen = new Set();
  for (const h of header) {
    if (seen.has(h)) throw new Error(`CSV header repeats the column "${h}"`);
    seen.add(h);
  }
  const body = rows.slice(1);
  const records = body.map(({ cells, line }) => {
    if (cells.length !== header.length) throw new Error(`CSV line ${line} has ${cells.length} cells, header has ${header.length}`);
    return Object.fromEntries(header.map((h, k) => [h, cells[k].trim()]));
  });
  return { header, records, lines: body.map((r) => r.line) };
}
