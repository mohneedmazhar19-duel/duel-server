const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

// يقدّم صفحة اللاعب والملفات الثابتة (صور الكروت وغيرها)
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent((req.url || '/').split('?')[0]);
  if (rel === '/' || rel === '') rel = '/arena.html';

  const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403);
    return res.end('forbidden');
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      // أي مسار غير موجود يرجّع الصفحة الرئيسية
      return fs.readFile(path.join(PUBLIC, 'arena.html'), (e2, html) => {
        if (e2) { res.writeHead(500); return res.end('error'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(html);
      });
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=86400',
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

const ELEMENTS = ['fire', 'water', 'earth'];
const BEATS = { fire: 'earth', earth: 'water', water: 'fire' }; // مين بيغلب مين
const rnd = (n) => Math.floor(Math.random() * n);
const newCard = () => ({ el: ELEMENTS[rnd(3)], power: 1 + rnd(5) });
const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

let waiting = null; // لاعب مستني خصم

function startGame(a, b) {
  const g = {
    players: [a, b],
    hp: [20, 20],
    hands: [0, 1].map(() => [newCard(), newCard(), newCard()]),
    picks: [null, null],
  };
  a.game = b.game = g;
  a.idx = 0;
  b.idx = 1;
  g.players.forEach((p, i) =>
    send(p, { type: 'start', you: g.hp[i], opp: g.hp[1 - i], hand: g.hands[i] })
  );
}

function resolveRound(g) {
  const c = [g.hands[0][g.picks[0]], g.hands[1][g.picks[1]]];
  const dmg = [0, 0]; // الضرر اللي واخده كل لاعب

  if (BEATS[c[0].el] === c[1].el) dmg[1] = c[0].power + 2;
  else if (BEATS[c[1].el] === c[0].el) dmg[0] = c[1].power + 2;
  else {
    const diff = c[0].power - c[1].power; // نفس العنصر: الأقوى بيغلب بالفرق
    if (diff > 0) dmg[1] = diff;
    else if (diff < 0) dmg[0] = -diff;
  }

  g.hp[0] -= dmg[0];
  g.hp[1] -= dmg[1];

  // استبدل الكروت اللي اتلعبت بكروت جديدة
  [0, 1].forEach((i) => (g.hands[i][g.picks[i]] = newCard()));

  const over = g.hp[0] <= 0 || g.hp[1] <= 0;
  g.players.forEach((p, i) => {
    send(p, {
      type: 'round',
      mine: c[i],
      theirs: c[1 - i],
      taken: dmg[i],
      dealt: dmg[1 - i],
      you: g.hp[i],
      opp: g.hp[1 - i],
      hand: g.hands[i],
      over,
      won: over ? g.hp[i] > g.hp[1 - i] : null,
    });
  });

  g.picks = [null, null];
  if (over) g.players.forEach((p) => (p.game = null));
}

wss.on('connection', (ws) => {
  // دخول طابور المبارزة
  if (waiting && waiting.readyState === 1) {
    const other = waiting;
    waiting = null;
    startGame(other, ws);
  } else {
    waiting = ws;
    send(ws, { type: 'waiting' });
  }

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const g = ws.game;
    if (!g || msg.type !== 'play') return;
    const i = Number(msg.card);
    if (!Number.isInteger(i) || i < 0 || i > 2) return;
    if (g.picks[ws.idx] !== null) return; // لعب بالفعل
    g.picks[ws.idx] = i;
    send(ws, { type: 'locked' });
    if (g.picks[0] !== null && g.picks[1] !== null) resolveRound(g);
  });

  ws.on('close', () => {
    if (waiting === ws) waiting = null;
    const g = ws.game;
    if (g) {
      g.players.forEach((p) => {
        if (p !== ws) { send(p, { type: 'left' }); p.game = null; }
      });
    }
  });
});

server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
