// Oh Hell rules engine. Pure logic, no networking.
'use strict';

const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11=J 12=Q 13=K 14=A
const ROUND_SIZES = [7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7];

function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push({ s, r });
  return d;
}

function shuffle(a, rng = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const cardId = c => c.s + c.r;
const sameCard = (a, b) => a.s === b.s && a.r === b.r;

function minBid(handSize) { return handSize >= 4 ? 1 : 0; }

class Game {
  /** players: array of player ids in clockwise seat order */
  constructor(playerIds, opts = {}) {
    if (playerIds.length < 3 || playerIds.length > 7) throw new Error('Oh Hell needs 3 to 7 players');
    this.ids = playerIds.slice();
    this.n = playerIds.length;
    this.rng = opts.rng || Math.random;
    this.roundIndex = -1;
    this.dealer = Math.floor(this.rng() * this.n) - 1; // becomes random seat after first deal's +1
    if (this.dealer < 0) this.dealer += this.n;
    this.totals = Array(this.n).fill(0);
    this.history = []; // per round: {handSize, trump, dealer, bids, tricks, points}
    this.phase = 'idle';
    this.startRound();
  }

  get handSize() { return ROUND_SIZES[this.roundIndex]; }
  get totalRounds() { return ROUND_SIZES.length; }
  seatOf(id) { return this.ids.indexOf(id); }
  next(seat) { return (seat + 1) % this.n; }

  startRound() {
    this.roundIndex++;
    this.dealer = this.next(this.dealer);
    const deck = shuffle(newDeck(), this.rng);
    const hs = this.handSize;
    this.hands = Array.from({ length: this.n }, () => []);
    // deal one at a time, clockwise starting left of dealer
    let seat = this.next(this.dealer);
    for (let k = 0; k < hs * this.n; k++) {
      this.hands[seat].push(deck.pop());
      seat = this.next(seat);
    }
    this.trumpCard = deck.pop();
    this.trump = this.trumpCard.s;
    this.bids = Array(this.n).fill(null);
    this.tricks = Array(this.n).fill(0);
    this.turn = this.next(this.dealer);
    this.bidOrder = [];
    this.trick = [];          // [{seat, card}]
    this.lastTrick = null;    // {plays, winner}
    this.leader = null;
    this.trickNumber = 0;
    this.phase = 'bidding';
    this.roundResult = null;
  }

  /** Legal bids for the seat whose turn it is. */
  legalBids(seat = this.turn) {
    const hs = this.handSize;
    const lo = minBid(hs);
    const out = [];
    for (let b = lo; b <= hs; b++) out.push(b);
    if (seat === this.dealer) {
      const others = this.bids.reduce((a, b, i) => a + (i === seat || b === null ? 0 : b), 0);
      const forbidden = hs - others;
      return { bids: out.filter(b => b !== forbidden), forbidden: out.includes(forbidden) ? forbidden : null };
    }
    return { bids: out, forbidden: null };
  }

  bid(seat, value) {
    if (this.phase !== 'bidding') throw new Error('Not bidding right now');
    if (seat !== this.turn) throw new Error('Not your turn to bid');
    const { bids, forbidden } = this.legalBids(seat);
    if (!Number.isInteger(value) || !bids.includes(value)) {
      if (value === forbidden) throw new Error(`As dealer you can't bid ${value}: total bids can't equal ${this.handSize}`);
      throw new Error('That bid is not allowed');
    }
    this.bids[seat] = value;
    this.bidOrder.push(seat);
    if (seat === this.dealer) {
      // Highest bid leads; ties go to whoever bid first (closest to dealer's left)
      let best = this.bidOrder[0];
      for (const s of this.bidOrder) if (this.bids[s] > this.bids[best]) best = s;
      this.leader = best;
      this.turn = best;
      this.phase = 'playing';
    } else {
      this.turn = this.next(seat);
    }
  }

  ledSuit() { return this.trick.length ? this.trick[0].card.s : null; }

  playable(seat) {
    if (this.phase !== 'playing' || seat !== this.turn) return [];
    const hand = this.hands[seat];
    const led = this.ledSuit();
    if (!led) return hand.slice();
    const follow = hand.filter(c => c.s === led);
    return follow.length ? follow : hand.slice();
  }

  play(seat, card) {
    if (this.phase !== 'playing') throw new Error('Not playing right now');
    if (seat !== this.turn) throw new Error('Not your turn');
    const hand = this.hands[seat];
    const idx = hand.findIndex(c => sameCard(c, card));
    if (idx < 0) throw new Error("You don't have that card");
    if (!this.playable(seat).some(c => sameCard(c, card))) throw new Error('You must follow suit');
    hand.splice(idx, 1);
    this.trick.push({ seat, card: { s: card.s, r: card.r } });
    if (this.trick.length < this.n) {
      this.turn = this.next(seat);
      return { trickComplete: false };
    }
    const winner = this.trickWinner(this.trick);
    this.tricks[winner]++;
    this.trickNumber++;
    this.lastTrick = { plays: this.trick, winner };
    this.phase = 'trickDone'; // caller shows the trick, then calls collectTrick()
    this.turn = null;
    return { trickComplete: true, winner };
  }

  trickWinner(trick) {
    const led = trick[0].card.s;
    let best = trick[0];
    for (const p of trick.slice(1)) {
      const c = p.card, b = best.card;
      const cT = c.s === this.trump, bT = b.s === this.trump;
      if (cT && !bT) best = p;
      else if (cT === bT && c.s === b.s && c.r > b.r) best = p;
      else if (!cT && !bT && c.s === led && b.s !== led) best = p;
    }
    return best.seat;
  }

  collectTrick() {
    if (this.phase !== 'trickDone') return;
    const winner = this.lastTrick.winner;
    this.trick = [];
    if (this.trickNumber === this.handSize) {
      this.finishRound();
    } else {
      this.phase = 'playing';
      this.turn = winner;
    }
  }

  finishRound() {
    const points = this.bids.map((b, i) => (this.tricks[i] === b ? b + 10 : this.tricks[i]));
    points.forEach((p, i) => (this.totals[i] += p));
    this.roundResult = {
      round: this.roundIndex + 1, handSize: this.handSize, trump: this.trump, trumpCard: this.trumpCard,
      dealer: this.dealer, bids: this.bids.slice(), tricks: this.tricks.slice(), points,
    };
    this.history.push(this.roundResult);
    this.phase = this.roundIndex + 1 >= this.totalRounds ? 'gameOver' : 'roundOver';
  }

  nextRound() {
    if (this.phase !== 'roundOver') throw new Error('Round is not over');
    this.startRound();
  }

  /** In 1-card rounds the dealer plays blind: they don't see their own card until it's played. */
  isBlind(seat) {
    return this.handSize === 1 && seat === this.dealer && seat >= 0 && this.hands[seat].length === 1;
  }

  /** What a given seat is allowed to see. */
  view(seat) {
    const legal = this.phase === 'bidding' && seat === this.turn ? this.legalBids(seat) : null;
    const blind = this.isBlind(seat);
    return {
      round: this.roundIndex + 1, totalRounds: this.totalRounds, handSize: this.handSize,
      roundSizes: ROUND_SIZES, phase: this.phase, dealer: this.dealer, turn: this.turn,
      trump: this.trump, trumpCard: this.trumpCard, bids: this.bids, tricks: this.tricks,
      totals: this.totals, trick: this.trick, lastTrick: this.lastTrick, leader: this.leader,
      handCounts: this.hands.map(h => h.length),
      hand: seat < 0 ? [] : blind ? [{ back: true }] : sortHand(this.hands[seat], this.trump),
      playable: seat < 0 ? [] : blind ? (this.playable(seat).length ? ['back'] : []) : this.playable(seat).map(cardId),
      blind,
      legalBids: legal, minBid: minBid(this.handSize), history: this.history, roundResult: this.roundResult,
    };
  }
}

function sortHand(hand, trump) {
  const order = ['S', 'H', 'C', 'D'];
  // put trump suit first, keep red/black alternating where possible
  const suits = [trump, ...order.filter(s => s !== trump)];
  return hand.slice().sort((a, b) => suits.indexOf(a.s) - suits.indexOf(b.s) || b.r - a.r);
}

module.exports = { Game, ROUND_SIZES, minBid, cardId, newDeck };
