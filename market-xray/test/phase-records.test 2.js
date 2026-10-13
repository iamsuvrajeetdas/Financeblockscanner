// Session phases on order-book records, after integration (SESS): which books may
// cross, and how each phase reads on screen. Built from the slice 1 test builders
// only, so a broken fixture fails elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeLiquiditySnapshot, makeQuote, reviveRecord, recordToInput, displayStatus, statusParts, evidenceState,
  SESSION_PHASES, AUCTION_PHASES, sessionPhaseAt, classifyDay, parseInstant,
} from '../src/index.js';
import { POLICY, T, snapshotInput, quoteInput } from './_support/builders.js';
import { expectCode } from './_support/date-guard.js';

const level = (price, quantity = 100) => ({ price, quantity });
const cov = (observed) => ({ observed, expected: 5, unit: 'levels', truncated: false });

/** A one-level-a-side book with the given best bid and best ask (either may be null for an empty side). */
function book(bestBid, bestAsk, over = {}) {
  const bids = bestBid === null ? [] : [level(bestBid)];
  const asks = bestAsk === null ? [] : [level(bestAsk)];
  return snapshotInput({ bids, asks, coverage: { bid: cov(bids.length), ask: cov(asks.length) }, ...over });
}

const CROSSED = ['690.00', '689.95'];
const LOCKED = ['690.00', '690.00'];
const REFUSING = ['continuous', 'post_close', 'closed'];
const ACCEPTING = ['pre_open', 'closing_auction', 'unknown'];

test('SESS-7 a crossed or locked book is refused outside an auction phase and accepted in one, when unknown, or without a phase', () => {
  assert.deepEqual([...REFUSING, ...ACCEPTING].sort(), [...SESSION_PHASES].sort(), 'every phase is covered');
  assert.deepEqual([...AUCTION_PHASES], ['pre_open', 'closing_auction']);
  for (const [bid, ask] of [CROSSED, LOCKED]) {
    for (const phase of REFUSING) {
      assert.throws(() => makeLiquiditySnapshot(book(bid, ask, { sessionPhase: phase })), (e) => {
        assert.equal(e.code, 'crossed_book', `${phase} ${bid}/${ask}`);
        assert.equal(e.kind, 'LiquiditySnapshot');
        assert.equal(e.field, 'bids[0].price');
        assert.ok(e.message.includes(`best bid is at or above best ask during ${phase} (got "${bid} / ${ask}"`), e.message);
        assert.match(e.message, /See SPEC\.md#err-crossed_book/);
        return true;
      });
    }
    for (const phase of ACCEPTING) {
      const accepted = makeLiquiditySnapshot(book(bid, ask, { sessionPhase: phase }));
      assert.equal(accepted.sessionPhase, phase);
      // The phase survives the JSON boundary, and a revived crossed book is still accepted.
      const revived = reviveRecord(JSON.stringify(accepted));
      assert.equal(revived.sessionPhase, phase);
      assert.deepEqual(recordToInput(revived), recordToInput(accepted));
    }
    assert.equal(makeLiquiditySnapshot(book(bid, ask)).sessionPhase, undefined, 'a slice 1 book without a phase may cross');
  }
  // A one-sided or empty book is never crossed, whatever the phase.
  for (const phase of SESSION_PHASES) {
    assert.equal(makeLiquiditySnapshot(book('690.00', null, { sessionPhase: phase })).sessionPhase, phase);
    assert.equal(makeLiquiditySnapshot(book(null, '689.95', { sessionPhase: phase })).sessionPhase, phase);
    assert.equal(makeLiquiditySnapshot(book(null, null, { sessionPhase: phase })).sessionPhase, phase);
    assert.equal(makeLiquiditySnapshot(book('689.95', '690.00', { sessionPhase: phase })).sessionPhase, phase, 'a normal spread');
  }
  expectCode(assert, () => makeLiquiditySnapshot(book('689.95', '690.00', { sessionPhase: 'lunch' })), 'bad_enum');
  // A revived record that claims a refusing phase is checked again.
  const json = JSON.parse(JSON.stringify(makeLiquiditySnapshot(book(...CROSSED, { sessionPhase: 'pre_open' }))));
  expectCode(assert, () => reviveRecord({ ...json, sessionPhase: 'continuous' }), 'crossed_book');
});

test('SESS-8 statuses by phase at the exchange time plus 5 s, Market closed whatever the age, and Demo data for synthetic books', () => {
  const exchange = '17:32:44';
  const at = (hms) => ({ asOf: T(hms), policy: POLICY });
  const phased = (phase, over = {}) => makeLiquiditySnapshot(snapshotInput({ exchangeTime: T(exchange), receiveTime: T('17:32:45'), sessionPhase: phase, ...over }));
  const expected = {
    continuous: 'Live',
    pre_open: 'Live · pre-open auction',
    closing_auction: 'Live · closing auction',
    post_close: 'Live · post-close session',
    unknown: `As of ${exchange}`,
    closed: `Market closed · as of ${exchange}`,
  };
  for (const [phase, words] of Object.entries(expected)) assert.equal(displayStatus(phased(phase), at('17:32:49')), words, phase);
  assert.equal(displayStatus(phased('closed'), at('17:33:00')), 'Market closed · as of 17:32:44', 'closed at 17:32:44, read at 17:33');
  assert.equal(displayStatus(phased('closed'), at('17:33:45')), 'Market closed · as of 17:32:44', 'closed and 61 s old: still Market closed, not Stale');
  assert.equal(displayStatus(phased('continuous'), at('17:33:45')), 'Stale · as of 17:32:44', 'a continuous book 61 s old is stale');
  const closedState = evidenceState(phased('closed'), at('17:33:00'));
  assert.deepEqual(closedState.reason, { code: 'market_closed' });
  const synthetic = phased('closed', { sourceId: 'fixture', provenance: 'synthetic' });
  assert.equal(displayStatus(synthetic, at('17:33:00')), 'Demo data · Market closed · as of 17:32:44');
  assert.deepEqual(statusParts(synthetic, at('17:33:00')), { status: 'Demo data · Market closed · as of 17:32:44', demo: true, stateText: 'Market closed · as of 17:32:44' });
  for (const phase of SESSION_PHASES) assert.doesNotMatch(displayStatus(phased(phase, { sourceId: 'fixture', provenance: 'synthetic' }), at('17:32:49')), /\bLive\b/, phase);
  // A quote carries no phase and reads Live while fresh.
  const quote = makeQuote(quoteInput({ exchangeTime: T(exchange), availableAt: T('17:32:45') }));
  assert.equal(displayStatus(quote, at('17:32:49')), 'Live');
  // The phase an adapter would set: after hours on a traded weekday the phase is closed.
  const dayStatus = classifyDay({ date: '2026-10-09', tradedCount: 200, watchedCount: 213 });
  assert.equal(dayStatus, 'session');
  const { phase } = sessionPhaseAt({ segment: 'EQ', casEligible: true }, parseInstant(T(exchange)), dayStatus);
  assert.equal(phase, 'closed');
  assert.equal(displayStatus(phased(phase), at('17:33:00')), 'Market closed · as of 17:32:44');
  assert.equal(sessionPhaseAt({ segment: 'EQ', casEligible: true }, parseInstant(T('15:20:00')), dayStatus).phase, 'closing_auction');
  assert.equal(sessionPhaseAt({ segment: 'EQ', casEligible: true }, parseInstant(T('10:00:00')), 'unknown').phase, 'unknown');
});
