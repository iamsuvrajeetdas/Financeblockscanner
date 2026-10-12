import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRows, parseCsv } from '../probe/csv.js';

test('PROBE-1 the CSV reader handles quotes, CRLF, a byte-order mark and padded headers', () => {
  const text = '﻿Date,Symbol , Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price\r\n' +
    '07-OCT-2026,ABC,"Example, Fund ""A"" (synthetic)",BUY,"1,20,000",686.44\r\n\r\n';
  const { header, records } = parseCsv(text);
  assert.deepEqual(header, ['Date', 'Symbol', 'Client Name', 'Buy/Sell', 'Quantity Traded', 'Trade Price / Wght. Avg. Price']);
  assert.equal(records.length, 1);
  assert.equal(records[0]['Client Name'], 'Example, Fund "A" (synthetic)');
  assert.equal(records[0]['Quantity Traded'], '1,20,000');
});

test('PROBE-2 the CSV reader refuses malformed files loudly', () => {
  assert.throws(() => parseRows('a,"b\n'), /unterminated quoted field starting on line 1/);
  assert.throws(() => parseCsv('a,b\n1,2,3\n'), /line 2 has 3 cells/);
  assert.throws(() => parseCsv('a,b\n1,2\n\n\n3,4,5'), /line 5 has 3 cells/, 'errors name the physical line');
  assert.deepEqual(parseCsv('a,b\r1,2\r\r3,"x\ny"\r').lines, [2, 4], 'CR line ends and quoted newlines keep line numbers');
  assert.throws(() => parseCsv('a,a\n1,2\n'), /repeats the column "a"/);
  assert.deepEqual(parseCsv(''), { header: [], records: [], lines: [] });
  assert.deepEqual(parseRows('x\n\n\ny\n'), [['x'], ['y']]);
});
