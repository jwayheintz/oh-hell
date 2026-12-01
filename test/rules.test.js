// Rules tests: node test/rules.test.js
'use strict';
const assert = require('assert');
const { Game, ROUND_SIZES } = require('../game');

let seed = 42;
const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('  ok -', name); };

t('13 rounds: 7 down to 1 and back up to 7', () => {
  assert.deepStrictEqual(ROUND_SIZES, [7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7]);
});

t('rejects fewer than 3 or more than 7 players', () => {
  assert.throws(() => new Game(['a', 'b']));
  assert.throws(() => new Game(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']));
});

t('7 players: 7 cards each plus trump card fits in one deck', () => {
  const g = new Game(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { rng });
  assert.strictEqual(g.hands.every(h => h.length === 7), true);
  const all = [...g.hands.flat(), g.trumpCard].map(c => c.s + c.r);
  assert.strictEqual(new Set(all).size, 50);
});

t('minimum bid is 1 with 4-7 cards and 0 with 1-3 cards', () => {
  const g = new Game(['a', 'b', 'c'], { rng });
  assert.strictEqual(g.handSize, 7);
  assert.strictEqual(g.legalBids().bids[0], 1);
  assert.throws(() => g.bid(g.turn, 0));
  g.roundIndex = 4; // force 3-card round
  g.roundIndex--; g.startRound();
  assert.strictEqual(g.handSize, 3);
  assert.strictEqual(g.legalBids().bids[0], 0);
});

t('bidding starts left of dealer and dealer bids last', () => {
  const g = new Game(['a', 'b', 'c', 'd'], { rng });
  assert.strictEqual(g.turn, (g.dealer + 1) % 4);
  g.bid(g.turn, 1); g.bid(g.turn, 1); g.bid(g.turn, 1);
  assert.strictEqual(g.turn, g.dealer);
});

t('dealer cannot make total bids equal tricks (1-card example from the rules)', () => {
  const g = new Game(['a', 'b', 'c', 'd'], { rng });
  g.roundIndex = 5; g.startRound(); // round 7: 1 card
  assert.strictEqual(g.handSize, 1);
  g.bid(g.turn, 0); g.bid(g.turn, 0); g.bid(g.turn, 0);
  const { bids, forbidden } = g.legalBids();
  assert.strictEqual(forbidden, 1);
  assert.deepStrictEqual(bids, [0]);
  assert.throws(() => g.bid(g.dealer, 1), /can't bid 1/);
  g.bid(g.dealer, 0);
});

t('dealer restriction ignored when forbidden value is out of range', () => {
  const g = new Game(['a', 'b', 'c'], { rng }); // 7 cards
  g.bid(g.turn, 7); g.bid(g.turn, 7); // others total 14 > 7: no forbidden bid
  assert.strictEqual(g.legalBids().forbidden, null);
  assert.strictEqual(g.legalBids().bids.length, 7);
});

t('highest bidder leads; ties go to the earlier bidder', () => {
  const g = new Game(['a', 'b', 'c', 'd'], { rng });
  const first = g.turn;
  g.bid(g.turn, 3); g.bid(g.turn, 1); g.bid(g.turn, 3);
  g.bid(g.turn, 1); // dealer: total 8 != 7
  assert.strictEqual(g.phase, 'playing');
  assert.strictEqual(g.leader, first);
  assert.strictEqual(g.turn, first);
});

t('must follow suit when able; trump beats led suit; highest of led suit wins otherwise', () => {
  const g = new Game(['a', 'b', 'c'], { rng });
  g.trump = 'H';
  assert.strictEqual(g.trickWinner([{ seat: 0, card: { s: 'S', r: 5 } }, { seat: 1, card: { s: 'S', r: 14 } }, { seat: 2, card: { s: 'D', r: 14 } }]), 1);
  assert.strictEqual(g.trickWinner([{ seat: 0, card: { s: 'S', r: 14 } }, { seat: 1, card: { s: 'H', r: 2 } }, { seat: 2, card: { s: 'S', r: 13 } }]), 1);
  assert.strictEqual(g.trickWinner([{ seat: 0, card: { s: 'S', r: 9 } }, { seat: 1, card: { s: 'H', r: 2 } }, { seat: 2, card: { s: 'H', r: 3 } }]), 2);
  // follow-suit enforcement
  g.phase = 'playing'; g.turn = 1; g.trick = [{ seat: 0, card: { s: 'S', r: 9 } }];
  g.hands[1] = [{ s: 'S', r: 4 }, { s: 'H', r: 14 }];
  assert.deepStrictEqual(g.playable(1).map(c => c.s + c.r), ['S4']);
  assert.throws(() => g.play(1, { s: 'H', r: 14 }), /follow suit/);
  g.hands[1] = [{ s: 'D', r: 4 }, { s: 'H', r: 14 }];
  assert.strictEqual(g.playable(1).length, 2);
});

t('scoring: made bid = bid + 10, missed = tricks taken', () => {
  const g = new Game(['a', 'b', 'c'], { rng });
  g.bids = [3, 0, 2]; g.tricks = [4, 0, 3];
  g.finishRound();
  assert.deepStrictEqual(g.roundResult.points, [4, 10, 3]);
});

t('full random game plays to the end with consistent totals', () => {
  for (let n = 3; n <= 7; n++) {
    const g = new Game(Array.from({ length: n }, (_, i) => 'p' + i), { rng });
    let rounds = 0;
    while (true) {
      while (g.phase === 'bidding') { const { bids } = g.legalBids(); g.bid(g.turn, bids[Math.floor(rng() * bids.length)]); }
      assert.notStrictEqual(g.bids.reduce((a, b) => a + b, 0), g.handSize);
      while (g.phase === 'playing' || g.phase === 'trickDone') {
        if (g.phase === 'trickDone') { g.collectTrick(); continue; }
        const opts = g.playable(g.turn); g.play(g.turn, opts[Math.floor(rng() * opts.length)]);
      }
      rounds++;
      assert.strictEqual(g.tricks.reduce((a, b) => a + b, 0), g.handSize);
      if (g.phase === 'gameOver') break;
      g.nextRound();
    }
    assert.strictEqual(rounds, 13);
    const sum = g.history.reduce((acc, r) => acc.map((v, i) => v + r.points[i]), Array(n).fill(0));
    assert.deepStrictEqual(sum, g.totals);
  }
});

console.log(`\n${passed} tests passed`);
