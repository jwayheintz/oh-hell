// Oh Hell online: zero-dependency Node.js server (HTTP + WebSocket + video signaling).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Game } = require('./game');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TRICK_PAUSE_MS = Number(process.env.TRICK_PAUSE_MS || 3000);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// ---------------------------------------------------------------- HTTP
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(PUBLIC, file);
  if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------------------------------------------------------------- Minimal WebSocket (RFC 6455)
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const conn = new Conn(socket);
  onConnection(conn);
});

class Conn {
  constructor(socket) {
    this.socket = socket; this.buf = Buffer.alloc(0); this.frags = []; this.open = true;
    this.handlers = { message: () => {}, close: () => {} };
    socket.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.parse(); });
    const end = () => { if (this.open) { this.open = false; this.handlers.close(); } };
    socket.on('close', end); socket.on('end', end); socket.on('error', end);
  }
  on(ev, fn) { this.handlers[ev] = fn; }
  parse() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return this.close(); // 1 MB cap
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < off + maskLen + len) return;
      const mask = masked ? this.buf.slice(off, off + 4) : null;
      let payload = this.buf.slice(off + maskLen, off + maskLen + len);
      if (mask) { payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]; }
      this.buf = this.buf.slice(off + maskLen + len);
      if (op === 0x8) return this.close();
      if (op === 0x9) { this.sendFrame(0xA, payload); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2 || op === 0x0) {
        this.frags.push(payload);
        if (fin) { const msg = Buffer.concat(this.frags).toString('utf8'); this.frags = []; this.handlers.message(msg); }
      }
    }
  }
  sendFrame(op, payload) {
    if (!this.open) return;
    const len = payload.length;
    let header;
    if (len < 126) header = Buffer.from([0x80 | op, len]);
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | op; header[1] = 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | op; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
    try { this.socket.write(Buffer.concat([header, payload])); } catch { /* ignore */ }
  }
  send(obj) { this.sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); }
  close() {
    if (!this.open) return;
    this.sendFrame(0x8, Buffer.alloc(0));
    this.open = false; this.handlers.close();
    try { this.socket.end(); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------- Rooms
const rooms = new Map(); // code -> room

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => letters[crypto.randomInt(letters.length)]).join(''); } while (rooms.has(code));
  return code;
}

function cleanName(n) { return String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 20); }

function newRoom() {
  const room = { code: makeCode(), players: [], hostId: null, game: null, log: [], timer: null, emptySince: null };
  rooms.set(room.code, room);
  return room;
}

function addLog(room, text) { room.log.push({ t: Date.now(), text }); if (room.log.length > 40) room.log.shift(); }

function publicPlayers(room) {
  return room.players.map(p => ({ id: p.id, name: p.name, connected: !!p.conn, video: p.video }));
}

function broadcastState(room) {
  for (const p of room.players) if (p.conn) p.conn.send(stateFor(room, p));
}

function stateFor(room, p) {
  const seat = room.game ? room.game.seatOf(p.id) : -1;
  return {
    type: 'state', code: room.code, you: p.id, hostId: room.hostId, players: publicPlayers(room),
    seats: room.game ? room.game.ids : null, game: room.game ? room.game.view(seat) : null, log: room.log.slice(-12),
  };
}

function nameOf(room, seat) { const id = room.game.ids[seat]; const p = room.players.find(x => x.id === id); return p ? p.name : '?'; }

const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
const RANK_TXT = r => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[r] || String(r));
const cardTxt = c => RANK_TXT(c.r) + SUIT_SYM[c.s];

// ---------------------------------------------------------------- Connections
function onConnection(conn) {
  let room = null, player = null;
  const err = message => conn.send({ type: 'error', message });

  conn.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    try {
      switch (msg.type) {
        case 'ping': conn.send({ type: 'pong' }); break;

        case 'create': case 'join': {
          const name = cleanName(msg.name);
          if (!name) return err('Please enter your name.');
          if (msg.type === 'create') room = newRoom();
          else {
            room = rooms.get(String(msg.code || '').toUpperCase().trim());
            if (!room) return err("That room code wasn't found. Check the code and try again.");
          }
          // Reclaim a seat: same token, or same name while that player is disconnected
          player = room.players.find(p => msg.token && p.token === msg.token) ||
                   room.players.find(p => !p.conn && p.name.toLowerCase() === name.toLowerCase());
          if (player) {
            if (player.conn && player.conn !== conn) player.conn.close();
          } else {
            if (room.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return err('Someone in this room already has that name. Try a different one.');
            if (room.game) return err('This game has already started. Ask the host to start a new game so you can join.');
            if (room.players.length >= 7) return err('This room is full (7 players max).');
            player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, conn: null, video: false };
            room.players.push(player);
            if (!room.hostId) room.hostId = player.id;
            addLog(room, `${name} joined.`);
          }
          player.conn = conn; player.name = name; room.emptySince = null;
          conn.send({ type: 'joined', code: room.code, id: player.id, token: player.token });
          for (const p of room.players) if (p !== player && p.conn) p.conn.send({ type: 'peer-joined', id: player.id });
          broadcastState(room);
          break;
        }

        default: {
          if (!room || !player) return err('Join a room first.');
          handleRoomMessage(room, player, msg, err);
        }
      }
    } catch (e) {
      err(e.message || 'Something went wrong.');
    }
  });

  conn.on('close', () => {
    if (!room || !player || player.conn !== conn) return;
    player.conn = null; player.video = false;
    for (const p of room.players) if (p.conn) p.conn.send({ type: 'peer-left', id: player.id });
    if (!room.game) {
      room.players = room.players.filter(p => p !== player);
      addLog(room, `${player.name} left.`);
      if (room.hostId === player.id) room.hostId = room.players[0] ? room.players[0].id : null;
    } else if (room.hostId === player.id) {
      const other = room.players.find(p => p.conn);
      if (other) room.hostId = other.id;
    }
    if (!room.players.some(p => p.conn)) room.emptySince = Date.now();
    broadcastState(room);
  });
}

function handleRoomMessage(room, player, msg, err) {
  const g = room.game;
  switch (msg.type) {
    case 'start': {
      if (player.id !== room.hostId) return err('Only the host can start the game.');
      if (g && g.phase !== 'gameOver') return err('A game is already in progress.');
      // drop anyone who left before (re)starting
      room.players = room.players.filter(p => p.conn);
      if (room.players.length < 3) return err('You need at least 3 players to start.');
      if (room.players.length > 7) return err('Oh Hell allows at most 7 players.');
      room.game = new Game(room.players.map(p => p.id));
      addLog(room, `New game! ${nameOf(room, room.game.dealer)} deals ${room.game.handSize} cards. OBAMA is ${cardTxt(room.game.trumpCard)}.`);
      broadcastState(room);
      break;
    }
    case 'bid': {
      if (!g) return;
      const seat = g.seatOf(player.id);
      g.bid(seat, Number(msg.value));
      addLog(room, `${player.name} bid ${msg.value}.`);
      if (g.phase === 'playing') addLog(room, `${nameOf(room, g.leader)} has the highest bid and leads.`);
      broadcastState(room);
      break;
    }
    case 'play': {
      if (!g) return;
      const seat = g.seatOf(player.id);
      // The blind dealer (1-card round) plays their face-down card without knowing what it is
      const card = msg.card && msg.card.back && g.isBlind(seat) ? g.hands[seat][0]
        : { s: String(msg.card && msg.card.s), r: Number(msg.card && msg.card.r) };
      const res = g.play(seat, card);
      if (res.trickComplete) {
        addLog(room, `${nameOf(room, res.winner)} won the trick.`);
        broadcastState(room);
        clearTimeout(room.timer);
        room.timer = setTimeout(() => {
          g.collectTrick();
          if (g.phase === 'roundOver' || g.phase === 'gameOver') {
            const r = g.roundResult;
            const made = r.bids.map((b, i) => (b === r.tricks[i] ? nameOf(room, i) : null)).filter(Boolean);
            addLog(room, `Round ${r.round} over. ${made.length ? 'Made their bid: ' + made.join(', ') + '.' : 'Nobody made their bid!'}`);
          }
          broadcastState(room);
        }, TRICK_PAUSE_MS);
      } else {
        broadcastState(room);
      }
      break;
    }
    case 'next-round': {
      if (!g || g.phase !== 'roundOver') return;
      g.nextRound();
      addLog(room, `Round ${g.roundIndex + 1}: ${nameOf(room, g.dealer)} deals ${g.handSize} card${g.handSize > 1 ? 's' : ''}. OBAMA is ${cardTxt(g.trumpCard)}.`);
      broadcastState(room);
      break;
    }
    case 'video': {
      player.video = !!msg.on;
      broadcastState(room);
      break;
    }
    case 'signal': {
      // Relay WebRTC offers/answers/ICE candidates between players in the same room
      const to = room.players.find(p => p.id === msg.to);
      if (to && to.conn) to.conn.send({ type: 'signal', from: player.id, data: msg.data });
      break;
    }
    case 'chat': {
      const text = String(msg.text || '').slice(0, 200).trim();
      if (text) { addLog(room, `${player.name}: ${text}`); broadcastState(room); }
      break;
    }
  }
}

// Clean up rooms nobody has been in for 2 hours
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) if (room.emptySince && now - room.emptySince > 2 * 3600 * 1000) { clearTimeout(room.timer); rooms.delete(code); }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Oh Hell server running on http://localhost:${PORT}`));
module.exports = { server, rooms, broadcastState };
