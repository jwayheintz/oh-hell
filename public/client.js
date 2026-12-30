// Oh Hell browser client
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
const RANK = r => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[r] || String(r));
const isRed = s => s === 'H' || s === 'D';
const cid = c => (c.back ? 'back' : c.s + c.r);

let ws = null, state = null, myId = null, selected = null, lastTurnKey = null, reconnectTimer = null;
let session = JSON.parse(sessionStorage.getItem('ohhell') || 'null'); // {code, token, name}

// ------------------------------------------------------------ Connection
function wsUrl() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }

function connect(onOpen) {
  ws = new WebSocket(wsUrl());
  ws.onopen = () => { $('banner').classList.add('hidden'); onOpen && onOpen(); };
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => {
    if (!session) return;
    showBanner('Connection lost. Reconnecting…');
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => connect(() => send({ type: 'join', code: session.code, name: session.name, token: session.token })), 2000);
  };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
setInterval(() => send({ type: 'ping' }), 25000); // keeps free hosting awake during a game

function handle(msg) {
  switch (msg.type) {
    case 'joined':
      myId = msg.id;
      session = { code: msg.code, token: msg.token, name: $('nameInput').value.trim() || (session && session.name) };
      sessionStorage.setItem('ohhell', JSON.stringify(session));
      history.replaceState(null, '', '?room=' + msg.code);
      break;
    case 'state': state = msg; myId = msg.you; render(); Video.sync(); break;
    case 'error':
      if (!state && /wasn't found/.test(msg.message)) { session = null; sessionStorage.removeItem('ohhell'); }
      showError(msg.message); break;
    case 'signal': Video.onSignal(msg.from, msg.data); break;
    case 'peer-joined': case 'peer-left': Video.resetPeer(msg.id); break;
  }
}

// ------------------------------------------------------------ Welcome
const params = new URLSearchParams(location.search);
if (params.get('room')) $('codeInput').value = params.get('room').toUpperCase();
$('nameInput').value = localStorage.getItem('ohhellName') || '';

function startSession(type) {
  const name = $('nameInput').value.trim();
  const code = $('codeInput').value.trim().toUpperCase();
  if (!name) return showError('Please enter your name.');
  if (type === 'join' && code.length !== 4) return showError('Enter the 4-letter table code.');
  localStorage.setItem('ohhellName', name);
  const token = session && session.code === code ? session.token : undefined;
  session = { code, name, token };
  const go = () => send({ type, name, code, token });
  if (ws && ws.readyState === 1) go(); else connect(go);
}
$('createBtn').onclick = () => startSession('create');
$('joinBtn').onclick = () => startSession('join');
$('codeInput').addEventListener('keydown', e => { if (e.key === 'Enter') startSession('join'); });
$('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') ($('codeInput').value ? startSession('join') : startSession('create')); });

// Rejoin automatically after a page refresh
if (session && session.code && session.token) {
  $('nameInput').value = session.name || '';
  connect(() => send({ type: 'join', code: session.code, name: session.name, token: session.token }));
}

function showError(text) {
  const el = state ? (state.game ? null : $('waitingError')) : $('welcomeError');
  if (el) { el.textContent = text; setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 6000); }
  else toast(text);
}
function toast(text) {
  const t = $('toast'); t.textContent = text; t.classList.remove('hidden');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.add('hidden'), 3500);
}
function showBanner(text) { $('banner').textContent = text; $('banner').classList.remove('hidden'); }

// ------------------------------------------------------------ Waiting room
$('copyLinkBtn').onclick = async () => {
  const link = location.origin + location.pathname + '?room=' + state.code;
  try { await navigator.clipboard.writeText(link); $('copyMsg').textContent = ' Copied! Paste it in a text to your family.'; }
  catch { $('copyMsg').textContent = ' ' + link; }
};
$('startBtn').onclick = () => send({ type: 'start' });
$('waitingCamBtn').onclick = () => Video.toggleCamera();

function renderWaiting() {
  $('roomCode').textContent = state.code;
  const ps = state.players;
  $('playerCount').textContent = `(${ps.length}/7)`;
  $('waitingPlayers').innerHTML = ps.map(p =>
    `<li><span class="dot" style="${p.connected ? '' : 'background:#ccc'}"></span><span>${esc(p.name)}${p.id === myId ? ' (you)' : ''}</span>` +
    `${p.id === state.hostId ? ' <span class="host">HOST</span>' : ''}${p.video ? ' <span title="Camera on">📷</span>' : ''}</li>`).join('');
  const isHost = state.hostId === myId;
  const connected = ps.filter(p => p.connected).length;
  $('startBtn').classList.toggle('hidden', !isHost);
  $('startBtn').disabled = connected < 3;
  $('waitingNote').textContent = isHost
    ? (connected < 3 ? `Waiting for at least ${3 - connected} more player${3 - connected > 1 ? 's' : ''}…` : 'Everyone here? Start when ready!')
    : `Waiting for ${nameById(state.hostId)} to start the game…`;
  $('waitingCamBtn').textContent = Video.local ? 'Camera is on ✓' : 'Turn on camera & mic';
  renderWaitingVideos();
}

// Everyone's camera, shown while waiting for the game to start
function renderWaitingVideos() {
  const box = $('waitingVideos');
  const ps = state.players.filter(p => p.connected);
  box.innerHTML = ps.map(p => `<div class="wtile"><div class="tile"><div class="avatar">${esc((p.name || '?').slice(0, 1).toUpperCase())}</div>` +
    `<div class="vslot" data-id="${esc(p.id)}"></div></div><div class="wname">${esc(p.name)}${p.id === myId ? ' (you)' : ''}</div></div>`).join('');
  box.querySelectorAll('.vslot').forEach(slot => {
    const id = slot.dataset.id, v = Video.elementFor(id);
    if (v) { slot.appendChild(v); if (v.paused) v.play().catch(() => {}); }
    slot.previousElementSibling.style.display = v && Video.isLive(id) ? 'none' : 'flex';
  });
}

// ------------------------------------------------------------ Rendering
function nameById(id) { const p = state && state.players.find(x => x.id === id); return p ? p.name : '?'; }
function seatName(seat) { return nameById(state.seats[seat]); }

function cardHTML(c, extra = '') {
  if (c.back) return `<div class="card back ${extra}" data-id="back"><div class="backmark">?</div></div>`;
  const face = c.r > 10 ? ' face' : '';
  return `<div class="card${isRed(c.s) ? ' red' : ''}${face} ${extra}" data-id="${cid(c)}">` +
    `<div class="corner">${RANK(c.r)}<small>${SUIT[c.s]}</small></div>` +
    `<div class="pip">${c.r > 10 ? RANK(c.r) + SUIT[c.s] : SUIT[c.s]}</div>` +
    `<div class="corner br">${RANK(c.r)}<small>${SUIT[c.s]}</small></div></div>`;
}
const chip = c => `<span class="chip-card${isRed(c.s) ? ' red' : ''}">${RANK(c.r)}${SUIT[c.s]}</span>`;

function render() {
  const inGame = !!state.game;
  $('welcome').classList.toggle('hidden', true);
  $('waiting').classList.toggle('hidden', inGame);
  $('table').classList.toggle('hidden', !inGame);
  if (!inGame) { renderWaiting(); return; }
  renderTable();
}

function mySeat() { return state.seats.indexOf(myId); }

function seatPos(seat, radiusX, radiusY) {
  // Me at the bottom; play goes clockwise = to my left on screen, then across, then right
  const n = state.seats.length, me = Math.max(0, mySeat());
  const k = (seat - me + n) % n;
  const a = Math.PI / 2 + (k * 2 * Math.PI) / n;
  return { x: 50 + radiusX * Math.cos(a), y: 50 + radiusY * Math.sin(a) };
}

function renderTable() {
  const g = state.game, me = mySeat();
  $('tbCode').textContent = state.code;
  $('tbRound').textContent = `Round ${g.round} of ${g.totalRounds} · ${g.handSize} card${g.handSize > 1 ? 's' : ''}`;
  $('tbTrump').innerHTML = `<span class="tb-suit${isRed(g.trump) ? ' red' : ''}">${SUIT[g.trump]} ${SUIT_NAME[g.trump]}</span>`;
  const bidSum = g.bids.reduce((a, b) => a + (b ?? 0), 0);
  const allBid = g.bids.every(b => b !== null);
  $('tbBids').innerHTML = allBid
    ? `Bids: ${bidSum} of ${g.handSize} <span class="muted">(${Math.abs(bidSum - g.handSize)} ${bidSum > g.handSize ? 'over' : 'under'})</span>`
    : `Bids: ${bidSum} of ${g.handSize}`;

  renderHand(g, me);
  renderSeats(g);
  renderTrick(g);
  renderCenter(g, me);
  placeCenter();
  renderSidebar(g, me);
  renderModal(g);
  document.body.classList.toggle('game-over', g.phase === 'gameOver');

  // Turn chime (re-layout seats on window resize too)
  const key = `${g.round}-${g.phase}-${g.turn}-${g.trick.length}`;
  if (g.turn === me && (g.phase === 'bidding' || g.phase === 'playing') && key !== lastTurnKey) chime();
  lastTurnKey = key;
}

const seatEls = new Map();
let layout = null;
function renderSeats(g, again) {
  const box = $('seats');
  const fresh = !box.querySelector('.seat');
  const ids = state.seats;
  const area = $('felt').getBoundingClientRect();
  $('felt').classList.toggle('many', ids.length >= 6);
  const sample = box.querySelector('.seat');
  const tileW = (sample ? sample.offsetWidth : 180) + 8, tileH = (sample ? sample.offsetHeight : 180) + 14;
  const radii = {
    x: Math.min(42, 50 - (tileW / 2 + 6) / Math.max(area.width, 1) * 100),
    y: Math.min(40, 50 - (tileH / 2) / Math.max(area.height, 1) * 100),
  };
  layout = { radii, tileW, tileH, w: Math.max(area.width, 1), h: Math.max(area.height, 1), n: ids.length };
  for (const [id, el] of seatEls) if (!ids.includes(id)) { el.remove(); seatEls.delete(id); }
  ids.forEach((id, seat) => {
    let el = seatEls.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'seat';
      el.innerHTML = '<div class="tile"><div class="avatar"></div><div class="vslot"></div><div class="badges"></div></div>' +
        '<div class="nameplate"><span class="nm"></span><span class="bt"></span></div>';
      box.appendChild(el); seatEls.set(id, el);
    }
    const p = state.players.find(x => x.id === id) || { name: '?', connected: false };
    const pos = seatPos(seat, radii.x, radii.y);
    el.style.left = pos.x + '%'; el.style.top = pos.y + '%';
    el.classList.toggle('turn', g.turn === seat && (g.phase === 'bidding' || g.phase === 'playing'));
    const wonTrick = g.phase === 'trickDone' && g.lastTrick && g.lastTrick.winner === seat;
    el.classList.toggle('won', !!wonTrick);
    el.querySelector('.avatar').textContent = (p.name || '?').slice(0, 1).toUpperCase();
    el.querySelector('.nm').textContent = p.name + (id === myId ? ' (you)' : '');
    const bid = g.bids[seat];
    const bt = el.querySelector('.bt');
    bt.className = 'bt' + (bid !== null && g.tricks[seat] === bid ? ' made' : '') + (bid !== null && g.tricks[seat] > bid ? ' over' : '');
    bt.innerHTML = bid === null ? (g.phase === 'bidding' && g.turn === seat ? 'Bidding…' : 'No bid yet')
      : `Bid <b>${bid}</b> · Won <b>${g.tricks[seat]}</b>`;
    el.querySelector('.badges').innerHTML =
      (g.dealer === seat ? '<span class="badge dealer">DEALER</span>' : '') +
      (!p.connected ? '<span class="badge away">AWAY</span>' : '');
    let wb = el.querySelector('.wonbadge');
    if (wonTrick && !wb) { wb = document.createElement('div'); wb.className = 'wonbadge'; wb.textContent = '★ Won the trick!'; el.querySelector('.tile').appendChild(wb); }
    if (!wonTrick && wb) wb.remove();
    // Attach video element (kept alive between renders)
    const slot = el.querySelector('.vslot');
    const v = Video.elementFor(id);
    if (v && v.parentNode !== slot) { slot.innerHTML = ''; slot.appendChild(v); if (v.paused) v.play().catch(() => {}); }
    if (!v && slot.firstChild) slot.innerHTML = '';
    el.querySelector('.avatar').style.display = v && Video.isLive(id) ? 'none' : 'flex';
  });
  if (fresh && !again) renderSeats(g, true);
}

function trickRadius(axis) {
  const many = state.seats.length >= 6;
  if (!layout) return many ? 14 : 10;
  const scale = many ? 0.72 : 0.85;
  const half = axis === 'x' ? (84 * scale) / 2 : (118 * scale) / 2;
  const seatHalf = axis === 'x' ? layout.tileW / 2 : layout.tileH / 2;
  const size = axis === 'x' ? layout.w : layout.h;
  const r = layout.radii[axis] - ((seatHalf + half + 6) / size) * 100;
  return Math.max(6, Math.min(axis === 'x' ? 16 : 14, r));
}

function renderTrick(g) {
  const plays = g.phase === 'trickDone' && g.lastTrick ? g.lastTrick.plays : g.trick;
  const winner = g.phase === 'trickDone' && g.lastTrick ? g.lastTrick.winner : null;
  $('trick').innerHTML = plays.map(p => {
    const pos = seatPos(p.seat, trickRadius('x'), trickRadius('y'));
    return `<div class="played${p.seat === winner ? ' win' : ''}" style="left:${pos.x}%;top:${pos.y}%">${cardHTML(p.card)}</div>`;
  }).join('');
}

function renderCenter(g, me) {
  const c = $('center');
  if (g.phase === 'bidding' && g.turn === me && g.legalBids) {
    const { bids, forbidden } = g.legalBids;
    const all = []; for (let b = g.minBid; b <= g.handSize; b++) all.push(b);
    c.innerHTML = `<div class="bidbox"><h3>Your bid</h3>` +
      `<div class="hint">How many tricks will you take? (${g.handSize} card${g.handSize > 1 ? 's' : ''} dealt` +
      `${g.minBid ? ', minimum bid is 1' : ''})</div>` +
      `<div class="opts">${all.map(b => `<button class="${bids.includes(b) ? 'primary' : ''}" data-bid="${b}" ${bids.includes(b) ? '' : 'disabled'}>${b}</button>`).join('')}</div>` +
      (forbidden !== null ? `<div class="note">You're the dealer, so you can't bid ${forbidden}: total bids can't equal ${g.handSize}.</div>` : '') +
      `</div>`;
    c.querySelectorAll('[data-bid]').forEach(b => (b.onclick = () => send({ type: 'bid', value: Number(b.dataset.bid) })));
    return;
  }
  if (g.phase === 'roundOver') {
    const r = g.roundResult;
    const made = state.seats.map((_, i) => i).filter(i => r.bids[i] === r.tricks[i]).map(seatName);
    const next = g.roundSizes[g.round];
    c.innerHTML = `<div class="roundbox"><h3>Round ${r.round} complete</h3>` +
      `<div class="made">${made.length ? 'Made their bid: <b>' + esc(made.join(', ')) + '</b>' : 'Nobody made their bid!'}</div>` +
      `<button class="primary" id="nextBtn">Deal round ${g.round + 1} (${next} card${next > 1 ? 's' : ''})</button></div>`;
    $('nextBtn').onclick = () => send({ type: 'next-round' });
    return;
  }
  if (g.phase === 'gameOver') {
    c.innerHTML = `<div class="msg big">🏆 ${esc(winnerText(g))}</div>`;
    return;
  }
  let msg = '';
  if (g.phase === 'bidding') msg = `Waiting for ${esc(seatName(g.turn))} to bid…`;
  else if (g.phase === 'playing' && g.trick.length === 0) msg = g.turn === me ? 'Your lead!' : `${esc(seatName(g.turn))} leads…`;
  // The turned-up card only shows while bidding, so it can't be mistaken for a played card
  const showTrump = g.phase === 'bidding';
  c.innerHTML = (showTrump ? `<div class="trumpshow"><span class="lbl">OBAMA</span>${cardHTML(g.trumpCard)}</div>` : '') +
    (msg ? `<div class="msg">${msg}</div>` : '');
}

// Put the center message in the open space between the players above and below it, shrinking it if needed,
// so it never covers anyone's camera.
function placeCenter() {
  const c = $('center');
  c.style.transform = 'translate(-50%, -50%)';
  if (!layout || !c.firstElementChild) return;
  const { w, h, tileW, tileH, radii } = layout;
  const cw = c.offsetWidth, ch = c.offsetHeight;
  const seatH = tileH - 14, seatW = tileW - 8;
  let top = 0, bottom = h;
  state.seats.forEach((_, s) => {
    const p = seatPos(s, radii.x, radii.y);
    const x = (p.x / 100) * w, y = (p.y / 100) * h;
    if (Math.abs(x - w / 2) >= cw / 2 + seatW / 2) return; // not in line with the message
    if (y < h / 2) top = Math.max(top, y + seatH / 2); else bottom = Math.min(bottom, y - seatH / 2);
  });
  const scale = Math.max(0.6, Math.min(1, (bottom - top - 12) / ch));
  c.style.top = ((top + bottom) / 2) + 'px';
  c.style.transform = `translate(-50%, -50%) scale(${scale})`;
}

function winnerText(g) {
  const best = Math.max(...g.totals);
  const winners = state.seats.map((_, s) => s).filter(s => g.totals[s] === best).map(seatName);
  return `${winners.join(' & ')} win${winners.length > 1 ? '' : 's'} with ${best} points!`;
}

function renderHand(g, me) {
  const hand = $('hand');
  const myTurnToPlay = g.phase === 'playing' && g.turn === me;
  if (!myTurnToPlay) selected = null;
  hand.classList.toggle('active', myTurnToPlay);
  hand.innerHTML = g.hand.map(c => {
    const ok = g.playable.includes(cid(c));
    return cardHTML(c, (myTurnToPlay ? (ok ? 'ok' : 'no') : '') + (selected === cid(c) ? ' sel' : ''));
  }).join('');
  hand.querySelectorAll('.card.ok').forEach(el => (el.onclick = () => {
    const id = el.dataset.id;
    if (selected === id) {
      const c = g.hand.find(x => cid(x) === id);
      selected = null;
      send({ type: 'play', card: c });
    } else { selected = id; renderHand(g, me); }
  }));
  const hm = $('handMsg');
  hm.className = 'hand-msg';
  if (g.blind && myTurnToPlay) {
    hm.classList.add('go');
    hm.textContent = selected ? 'Tap your card again to play it… and find out what it is!' : "Your turn: you're the dealer, so your card is a mystery. Tap it twice to play it.";
  } else if (g.blind) {
    hm.textContent = g.phase === 'bidding' && g.turn === me ? "You're the dealer: you can't see your card this round. Bid ↑" : "You're the dealer this round, so your card stays face down until you play it.";
  } else if (myTurnToPlay) {
    hm.classList.add('go');
    const led = g.trick.length ? g.trick[0].card.s : null;
    hm.textContent = selected ? 'Tap the card again to play it.' :
      (led && g.playable.length && g.playable.every(id => id[0] === led) ? `Your turn: you must follow ${SUIT_NAME[led]}.` : 'Your turn: tap a card, then tap again to play.');
  } else if (g.phase === 'bidding' && g.turn === me) hm.textContent = 'Your turn to bid ↑';
  else if (g.phase === 'playing') hm.textContent = `Waiting for ${seatName(g.turn)}…`;
  else hm.textContent = '';
}

function renderSidebar(g, me) {
  const order = state.seats.map((id, s) => s).sort((a, b) => g.totals[b] - g.totals[a]);
  $('scoreMini').innerHTML = order.map(s =>
    `<tr class="${s === me ? 'me' : ''}"><td>${esc(seatName(s))}</td><td class="num">${g.totals[s]}</td></tr>`).join('');

  // Round-by-round history, always visible
  const many = state.seats.length >= 6;
  document.querySelector('.sidebar').classList.toggle('many', many);
  const short = n => n.slice(0, many ? 3 : 5);
  const head = state.seats.map((_, s) => `<th title="${esc(seatName(s))}">${esc(short(seatName(s)))}</th>`).join('');
  const rows = g.history.map(r => `<tr><td class="rd">${r.handSize}<span class="${isRed(r.trump) ? 'red' : ''}">${SUIT[r.trump]}</span></td>` +
    r.points.map((p, s) => `<td class="${r.bids[s] === r.tricks[s] ? 'made' : ''}" title="${esc(seatName(s))}: bid ${r.bids[s]}, won ${r.tricks[s]}">${p}</td>`).join('') + '</tr>').join('');
  const upcoming = g.roundSizes.slice(g.history.length).map((n, i) =>
    `<tr class="future${i === 0 && g.phase !== 'roundOver' && g.phase !== 'gameOver' ? ' now' : ''}"><td class="rd">${n}</td>${state.seats.map(() => '<td></td>').join('')}</tr>`).join('');
  $('history').innerHTML = `<thead><tr><th class="rd" title="Cards dealt">${many ? '#' : 'Cards'}</th>${head}</tr></thead><tbody>${rows}${upcoming}</tbody>`;

  // End of game: winner + new game button, here in the sidebar so it never covers anyone's camera
  const end = $('endBox');
  if (g.phase === 'gameOver') {
    end.classList.remove('hidden');
    end.innerHTML = `<div class="trophy">🏆 ${esc(winnerText(g))}</div>` +
      (state.hostId === myId ? `<button class="primary" id="againBtn">Start a new game</button>`
        : `<div class="muted small-text">${esc(nameById(state.hostId))} can start a new game when everyone's ready.</div>`);
    const ab = $('againBtn'); if (ab) ab.onclick = () => send({ type: 'start' });
  } else end.classList.add('hidden');
}

// ------------------------------------------------------------ Modals
let modalMode = null; // 'scorecard' when user opened it
$('scoreBtn').onclick = () => { modalMode = 'scorecard'; renderModal(state.game); };
$('modal').addEventListener('click', e => { if (e.target === $('modal') && modalMode === 'scorecard') { modalMode = null; renderModal(state.game); } });

function renderModal(g) {
  if (modalMode === 'scorecard') { showScorecard(g); return; }
  $('modal').classList.add('hidden');
}

function showScorecard(g) {
  $('modalBody').innerHTML = `<h2>Scorecard</h2>${scorecardHTML(g)}<div class="modal-actions"><button class="primary" id="closeCardBtn">Close</button></div>`;
  $('modal').classList.remove('hidden');
  $('closeCardBtn').onclick = () => { modalMode = null; renderModal(g); };
}

function scorecardHTML(g) {
  const head = state.seats.map((_, s) => `<th>${esc(seatName(s))}</th>`).join('');
  const rows = g.history.map(r => `<tr><td>${r.round} <span class="muted">(${r.handSize}${SUIT[r.trump]})</span></td>` +
    r.points.map((p, s) => `<td class="${r.bids[s] === r.tricks[s] ? 'made' : 'miss'}">${p}<small>bid ${r.bids[s]}, won ${r.tricks[s]}</small></td>`).join('') + '</tr>').join('');
  const tot = `<tr class="total"><td>Total</td>${g.totals.map(t => `<td>${t}</td>`).join('')}</tr>`;
  return `<table class="results scorecard"><tr><th>Round</th>${head}</tr>${rows || ''}${tot}</table>`;
}

// ------------------------------------------------------------ Sound
let audioCtx = null;
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), gn = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = 880; gn.gain.value = 0.0001;
    o.connect(gn); gn.connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    gn.gain.exponentialRampToValueAtTime(0.15, t + 0.02); gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.start(t); o.stop(t + 0.4);
  } catch { /* sound is optional */ }
}

// ------------------------------------------------------------ Video (WebRTC mesh)
// For each pair of players, only the one with the smaller id ever sends offers, so offers never collide.
// Every connection always carries one audio + one video slot; turning a camera on or off just swaps the
// track in that slot (replaceTrack), so no renegotiation is needed.
const Video = {
  local: null, peers: new Map(), els: new Map(), camOn: true, micOn: true,
  config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] },

  async toggleCamera() {
    if (!this.local) {
      try {
        this.local = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 } },
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (e) {
        toast('Could not turn on your camera. Check that your browser has permission to use it.');
        return;
      }
      const v = this.makeEl(myId, true); v.srcObject = this.local;
      for (const [, st] of this.peers) this.attachLocal(st.pc);
      send({ type: 'video', on: true });
      this.updateButtons(); if (state) render();
      return;
    }
    this.camOn = !this.camOn;
    this.local.getVideoTracks().forEach(t => (t.enabled = this.camOn));
    send({ type: 'video', on: this.camOn });
    this.updateButtons(); if (state) render();
  },
  toggleMic() {
    if (!this.local) return this.toggleCamera();
    this.micOn = !this.micOn;
    this.local.getAudioTracks().forEach(t => (t.enabled = this.micOn));
    this.updateButtons();
  },
  updateButtons() {
    $('camBtn').textContent = !this.local ? '📷 Video' : this.camOn ? '📷 Camera' : '📷 Camera off';
    $('camBtn').classList.toggle('off', !!this.local && !this.camOn);
    $('micBtn').textContent = !this.local ? '🎤 Mic' : this.micOn ? '🎤 Mic' : '🔇 Muted';
    $('micBtn').classList.toggle('off', !!this.local && !this.micOn);
  },
  makeEl(id, isLocal) {
    let v = this.els.get(id);
    if (!v) {
      v = document.createElement('video');
      v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', '');
      if (isLocal) { v.muted = true; v.classList.add('mirror'); }
      this.els.set(id, v);
    }
    return v;
  },
  elementFor(id) { return this.els.get(id) || null; },
  isLive(id) {
    if (id === myId) return !!this.local && this.camOn;
    const p = state && state.players.find(x => x.id === id);
    const v = this.els.get(id);
    return !!(p && p.video && v && v.srcObject);
  },
  attachLocal(pc) {
    if (!this.local) return;
    for (const t of pc.getTransceivers()) {
      const kind = t.receiver.track.kind;
      const track = this.local.getTracks().find(x => x.kind === kind);
      if (track && t.sender.track !== track) {
        if (t.direction !== 'sendrecv') t.direction = 'sendrecv';
        t.sender.replaceTrack(track).catch(() => {});
      }
    }
  },
  newPeer(id) {
    const old = this.peers.get(id); if (old) old.pc.close();
    const pc = new RTCPeerConnection(this.config);
    const st = { pc, pending: [], queue: Promise.resolve(), offerer: myId < id };
    this.peers.set(id, st);
    pc.onicecandidate = ({ candidate }) => { if (candidate) send({ type: 'signal', to: id, data: { candidate } }); };
    pc.ontrack = () => {
      const v = this.makeEl(id, false);
      const stream = new MediaStream(pc.getReceivers().map(r => r.track).filter(t => t.readyState === 'live'));
      v.srcObject = stream; v.play().catch(() => {});
      if (state && state.game) renderSeats(state.game); else if (state) renderWaitingVideos();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && st.offerer && this.peers.get(id) === st) this.offer(id, true);
    };
    return st;
  },
  async offer(id, iceRestart) {
    const st = iceRestart ? this.peers.get(id) : this.newPeer(id);
    const pc = st.pc;
    if (!iceRestart) {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
      pc.addTransceiver('video', { direction: 'sendrecv' });
      this.attachLocal(pc);
    }
    const desc = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(desc);
    send({ type: 'signal', to: id, data: { description: pc.localDescription, restart: !!iceRestart } });
  },
  onSignal(from, data) {
    let st = this.peers.get(from);
    // A fresh offer means the other side started a new connection: start fresh too
    if (data.description && data.description.type === 'offer' && !(data.restart && st)) st = this.newPeer(from);
    if (!st) return; // candidate for a connection we've already replaced
    st.queue = st.queue.then(() => this.process(st, from, data)).catch(e => console.warn(e));
  },
  async process(st, from, { description, candidate }) {
    if (this.peers.get(from) !== st) return; // replaced by a newer connection
    const pc = st.pc;
    if (pc.signalingState === 'closed') return;
    if (description) {
      await pc.setRemoteDescription(description);
      if (description.type === 'offer') {
        for (const t of pc.getTransceivers()) t.direction = 'sendrecv';
        this.attachLocal(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        send({ type: 'signal', to: from, data: { description: pc.localDescription } });
      }
      for (const c of st.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (candidate) {
      if (!pc.remoteDescription) st.pending.push(candidate);
      else await pc.addIceCandidate(candidate).catch(() => {});
    }
  },
  resetPeer(id) {
    const st = this.peers.get(id);
    if (st) { st.pc.close(); this.peers.delete(id); }
    const v = this.els.get(id); if (v) { v.srcObject = null; v.remove(); this.els.delete(id); }
    this.sync();
  },
  // Keep a connection to every other connected player (the smaller id starts it)
  sync() {
    if (!state || !myId) return;
    for (const p of state.players) {
      if (p.id === myId) continue;
      if (!p.connected) { if (this.peers.has(p.id)) this.resetPeer(p.id); continue; }
      if (!this.peers.has(p.id) && myId < p.id) this.offer(p.id).catch(e => console.warn(e));
    }
  },
};
$('camBtn').onclick = () => Video.toggleCamera();
$('micBtn').onclick = () => Video.toggleMic();
Video.updateButtons();

window.addEventListener('resize', () => { if (state && state.game) { renderSeats(state.game); placeCenter(); } });
