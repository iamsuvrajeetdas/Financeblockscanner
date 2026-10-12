// Print every synthetic fixture as it would read on screen: label, evidence line
// and display status at FIXTURE_AS_OF. Run with `npm run demo`.
import { EVIDENCE_FIXTURES, FIXTURE_AS_OF, FIXTURE_POLICY, relatedFor, candidates } from '../src/fixtures.js';
import { evidenceLabel, evidenceLine, displayStatus } from '../src/display.js';
import { formatLevel } from '../src/text.js';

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
