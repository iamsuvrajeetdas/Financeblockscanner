// Print every synthetic fixture as it would read on screen: label, evidence line
// and display status at FIXTURE_AS_OF, then each stock's demo history (Past
// comparisons) as comparisonView words it. Run with `npm run demo`.
import { EVIDENCE_FIXTURES, FIXTURE_AS_OF, FIXTURE_POLICY, relatedFor, candidates } from '../src/fixtures.js';
import { FIXTURE_HISTORY } from '../src/history-fixtures.js';
import { evidenceLabel, evidenceLine, displayStatus } from '../src/display.js';
import { comparisonView } from '../src/comparison-display.js';
import { formatLevel, SEP } from '../src/text.js';

const selectors = {
  'fx-depth-hindalco': { side: 'bid', index: 4 },
  'fx-depth-tatasteel': { side: 'ask', index: 1 },
  'fx-depth-infy': { side: 'ask', index: 2 },
  'fx-depth-jswsteel-circuit': { side: 'ask' },
};

console.log(`Market X-Ray demo · synthetic fixtures · as of ${FIXTURE_AS_OF}`);
console.log('');
for (const subject of EVIDENCE_FIXTURES) {
  const ctx = { asOf: FIXTURE_AS_OF };
  const selector = selectors[subject.id];
  if (selector) ctx.selector = selector;
  const statusCtx = { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY };
  if (subject.kind === 'InstitutionalActivity') statusCtx.related = relatedFor(subject);
  if (selector) statusCtx.selector = selector;
  const label = evidenceLabel(subject, selector ? { selector } : {});
  const name = subject.kind === 'Unavailable' ? `missing ${subject.missingKind}` : subject.id;
  console.log(`${name.padEnd(28)} ${label}`);
  console.log(`${''.padEnd(28)} ${evidenceLine(subject, ctx)}`);
  console.log(`${''.padEnd(28)} [${displayStatus(subject, statusCtx)}]`);
}
console.log('');
for (const setup of Object.values(candidates)) {
  console.log(`${setup.id}: ${setup.direction} · primary ${formatLevel(setup.primaryLevel)} (${setup.primaryLevel.semantics}, ${setup.primaryLevel.liveness})`);
}
console.log('');
console.log('Past comparisons (synthetic demo history)');
for (const [symbol, result] of Object.entries(FIXTURE_HISTORY)) {
  const view = comparisonView(result, { asOf: FIXTURE_AS_OF, policy: FIXTURE_POLICY });
  console.log(`${symbol.padEnd(28)} [${view.status}]`);
  if (!view.available) {
    console.log(`${''.padEnd(28)} ${view.missing}`);
    continue;
  }
  console.log(`${''.padEnd(28)} ${view.found}`);
  for (const table of view.tables) {
    const median = table.rows.find((row) => row.label === 'Median change');
    console.log(`${''.padEnd(28)} ${table.title}${SEP}${median.label}: ${view.columns.map((column, i) => `${column} ${median.cells[i]}`).join(', ')}`);
  }
  if (view.empty) console.log(`${''.padEnd(28)} ${view.empty}`);
}
