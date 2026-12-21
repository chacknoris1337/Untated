// Parkour Builder: локальный сервер игры + мультиплеер.
// Только HTTP (без WebSocket и внешних зависимостей), поэтому работает и через прокси
// предпросмотра в песочнице.
// Запуск:  node server.js            (порт 8080, или PORT=xxxx node server.js)
//
// Раздаёт статику (game.html) и API:
//   POST /api/sync   тело: { id?, name, state? }  -> { id, online, list }
//                    клиент шлёт своё состояние ~10 раз в секунду и получает список остальных игроков
//   POST /api/leave  тело: { id }                 -> { ok: true }
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const STALE_MS = 4000;         // игрок без запросов дольше 4 с считается отключившимся
const MAX_BODY = 8192;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

// ---------- состояние игроков ----------
const players = new Map();   // id -> { id, name, state, seen }
let nextId = 1;

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').slice(0, max);

function sanitizeState(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    lvl: Math.max(0, Math.min(99, Math.floor(num(s.lvl)))),
    x: num(s.x), y: num(s.y), z: num(s.z), yaw: num(s.yaw),
    hp: Math.max(0, Math.min(9, Math.floor(num(s.hp, 3)))),
    dead: !!s.dead,
    tool: Math.max(0, Math.min(2, Math.floor(num(s.tool)))),
  };
}

function prune(now) {
  for (const [id, p] of players) if (now - p.seen > STALE_MS) players.delete(id);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleApi(req, res, urlPath) {
  if (req.method !== 'POST') { sendJSON(res, 405, { error: 'POST only' }); return; }
  let body;
  try { body = await readBody(req); }
  catch (e) { sendJSON(res, 400, { error: 'bad json' }); return; }

  const now = Date.now();
  prune(now);

  if (urlPath === '/api/sync') {
    let p = players.get(Number(body.id));
    if (!p) {
      p = { id: nextId++, name: 'Игрок', state: null, seen: now };
      players.set(p.id, p);
    }
    p.name = clean(body.name, 16) || 'Игрок';
    const st = sanitizeState(body.state);
    if (st) p.state = st;
    p.seen = now;
    const list = [];
    for (const o of players.values()) {
      if (o.id === p.id || !o.state) continue;
      list.push({ id: o.id, name: o.name, ...o.state });
    }
    sendJSON(res, 200, { id: p.id, online: players.size, list });
    return;
  }

  if (urlPath === '/api/leave') {
    players.delete(Number(body.id));
    sendJSON(res, 200, { ok: true, online: players.size });
    return;
  }

  sendJSON(res, 404, { error: 'unknown api' });
}

// ---------- HTTP ----------
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath.startsWith('/api/')) { handleApi(req, res, urlPath); return; }

  let filePath = urlPath === '/' ? '/game.html' : urlPath;
  const file = path.normalize(path.join(ROOT, filePath));
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Не найдено'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Parkour Builder: http://localhost:${PORT}/game.html  (мультиплеер: /api/sync)`);
});
