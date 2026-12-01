// End-to-end: real server + simulated players over WebSockets.
// Run: TRICK_PAUSE_MS=5 PORT=3999 node test/e2e.test.js
'use strict';
process.env.PORT = process.env.PORT || '3999';
process.env.TRICK_PAUSE_MS = process.env.TRICK_PAUSE_MS || '5';
const assert = require('assert');
require('../server');
const URL = `ws://localhost:${process.env.PORT}/ws`;

function bot(name) {
  const b = { name, state: null, errors: [], joined: null, ws: null, signals: [] };
  b.connect = () => new Promise(res => {
    b.ws = new WebSocket(URL);
    b.ws.onopen = res;
    b.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.type === 'state') b.state = m;
      if (m.type === 'joined') b.joined = m;
      if (m.type === 'error') b.errors.push(m.message);
      if (m.type === 'signal') b.signals.push(m);
    };
  });
  b.send = o => b.ws.send(JSON.stringify(o));
  return b;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(5); } }

(async () => {
  const names = ['Mom', 'Dad', 'Aunt Jo', 'Sam'];
  const bots = names.map(bot);
  for (const b of bots) await b.connect();
  bots[0].send({ type: 'create', name: 'Mom' });
  await until(() => bots[0].joined);
  const code = bots[0].joined.code;
  console.log('  room', code);

  // Errors: bad code, duplicate name, start with too few
  bots[1].send({ type: 'join', name: 'Dad', code: 'ZZZZ' });
  await until(() => bots[1].errors.length);
  bots[0].send({ type: 'start' });
  await until(() => bots[0].errors.some(e => /at least 3/.test(e)));
  for (const b of bots.slice(1)) b.send({ type: 'join', name: b.name, code });
  await until(() => bots.every(b => b.state && b.state.players.length === 4));
  const dup = bot('Mom2'); await dup.connect(); dup.send({ type: 'join', name: 'mom', code });
  await until(() => dup.errors.some(e => /already has that name/.test(e)));
  dup.ws.close();
  console.log('  ok - lobby errors and joins');

  // Non-host cannot start
  bots[1].send({ type: 'start' });
  await until(() => bots[1].errors.some(e => /Only the host/.test(e)));
  bots[0].send({ type: 'start' });
  await until(() => bots.every(b => b.state && b.state.game));
  console.log('  ok - host started game');

  // Hidden information: each player sees only their own hand
  const g0 = bots[0].state.game;
  assert.strictEqual(g0.hand.length, 7);
  assert.ok(!JSON.stringify(bots[0].state).includes('"hands"'));
  console.log('  ok - hands are private');

  // Signaling relay
  bots[0].send({ type: 'signal', to: bots[1].joined.id, data: { hello: 1 } });
  await until(() => bots[1].signals.length);
  assert.strictEqual(bots[1].signals[0].from, bots[0].joined.id);
  console.log('  ok - video signaling relays between players');

  const byId = id => bots.find(b => b.joined && b.joined.id === id);
  let reconnected = false, dealerBlocked = false, rounds = 0, lastRound = 1;
  while (true) {
    const s = bots[0].state, g = s.game;
    if (g.round !== lastRound) { rounds++; lastRound = g.round; }
    if (g.phase === 'gameOver') break;
    if (g.phase === 'roundOver') {
      const r = g.roundResult;
      r.points.forEach((p, i) => assert.strictEqual(p, r.bids[i] === r.tricks[i] ? r.bids[i] + 10 : r.tricks[i]));
      bots[2].send({ type: 'next-round' }); // anyone can deal the next round
      await until(() => bots[0].state.game.phase === 'bidding'); continue;
    }
    if (g.phase === 'trickDone') { await until(() => bots[0].state.game.phase !== 'trickDone'); continue; }
    const actorId = s.seats[g.turn];
    const actor = byId(actorId);
    await until(() => actor.state.game.turn === g.turn && actor.state.game.phase === g.phase && actor.state.game.trick.length === g.trick.length);
    const ag = actor.state.game;

    // Mid-game disconnect + rejoin with token (round 3)
    if (!reconnected && ag.round === 3 && ag.phase === 'playing') {
      const tok = actor.joined.token, nm = actor.name;
      actor.ws.close();
      await until(() => bots[0].state.players.find(p => p.id === actorId && !p.connected));
      actor.joined = null; actor.state = null;
      await actor.connect();
      actor.send({ type: 'join', code, name: nm, token: tok });
      await until(() => actor.joined && actor.state && actor.state.game);
      assert.strictEqual(actor.joined.id, actorId);
      assert.strictEqual(actor.state.game.hand.length, ag.hand.length);
      reconnected = true;
      console.log('  ok - player dropped and rejoined mid-round with same hand');
      continue;
    }

    const before = JSON.stringify(bots[0].state.game.bids) + bots[0].state.game.trick.length + bots[0].state.game.phase + bots[0].state.game.turn;
    if (ag.phase === 'bidding') {
      const { bids, forbidden } = ag.legalBids;
      if (forbidden !== null && !dealerBlocked) {
        const errs = actor.errors.length;
        actor.send({ type: 'bid', value: forbidden });
        await until(() => actor.errors.length > errs);
        assert.ok(/can't bid/.test(actor.errors.at(-1)));
        dealerBlocked = true;
        console.log('  ok - server blocks the dealer\'s forbidden bid:', actor.errors.at(-1));
      }
      actor.send({ type: 'bid', value: bids[Math.floor(Math.random() * bids.length)] });
    } else {
      // try an illegal off-suit play once when following is required
      const okIds = ag.playable;
      const bad = ag.hand.find(c => !okIds.includes(c.s + c.r));
      if (bad && Math.random() < 0.3) {
        const errs = actor.errors.length;
        actor.send({ type: 'play', card: bad });
        await until(() => actor.errors.length > errs);
        assert.ok(/follow suit/.test(actor.errors.at(-1)));
      }
      const pick = ag.hand.find(c => okIds.includes(c.s + c.r));
      actor.send({ type: 'play', card: pick });
    }
    await until(() => {
      const ng = bots[0].state.game;
      return JSON.stringify(ng.bids) + ng.trick.length + ng.phase + ng.turn !== before;
    });
  }
  const fg = bots[0].state.game;
  assert.strictEqual(fg.history.length, 13);
  const sums = fg.history.reduce((a, r) => a.map((v, i) => v + r.points[i]), [0, 0, 0, 0]);
  assert.deepStrictEqual(sums, fg.totals);
  fg.history.forEach(r => assert.notStrictEqual(r.bids.reduce((a, b) => a + b, 0), r.handSize));
  console.log('  ok - full 13-round game finished. Final totals:',
    fg.totals.map((t, i) => `${bots[0].state.players.find(p => p.id === bots[0].state.seats[i]).name} ${t}`).join(', '));
  assert.ok(reconnected && dealerBlocked);

  // Play again
  bots[0].send({ type: 'start' });
  await until(() => bots[0].state.game.phase === 'bidding' && bots[0].state.game.round === 1);
  console.log('  ok - host can start a new game');
  console.log('\nE2E PASSED');
  process.exit(0);
})().catch(e => { console.error('E2E FAILED', e); process.exit(1); });
