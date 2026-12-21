// Parkour Builder: локальный сервер игры + мультиплеер.
// Только HTTP (без WebSocket и внешних зависимостей), поэтому работает через прокси предпросмотра.
// Запуск:  node server.js            (порт 8080, или PORT=xxxx node server.js)
//
// Раздаёт статику (game.html) и API:
//   POST /api/sync   -> { id, online, lvl, host, seq, ops, full, snap, snapAge, list, ev }
//       Клиент присылает своё состояние, свои операции над миром (блоки, подбор), снимок врагов
//       (если он хост уровня) и события для других игроков. Сервер отвечает списком игроков,
//       новыми операциями мира, снимком врагов от хоста и событиями, адресованными этому игроку.
//   POST /api/leave  { id }  -> { ok: true }
//
// Хост уровня — самый ранний (наименьший id) активный игрок на этом уровне.
// Он симулирует врагов и пули; остальные показывают его снимки.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const STALE_MS = 3000;          // игрок без запросов дольше 3 с считается отключившимся
const SNAP_STALE_MS = 1000;     // снимок врагов старше 1 с не применяется
const LOG_MAX = 500;            // сколько операций мира хранить для догоняющих клиентов
const MAX_BODY = 64 * 1024;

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

// ---------- состояние ----------
const players = new Map();   // id -> { id, name, state, seen, inbox: [] }
const levels = new Map();    // lvl -> { seq, log: [], blocks: Map(gid -> op), snap: null }
let nextId = 1;

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').slice(0, max);
const clampInt = (v, lo, hi, d = lo) => Math.max(lo, Math.min(hi, Math.floor(num(v, d))));

function getLevel(lvl) {
  let L = levels.get(lvl);
  if (!L) { L = { seq: 0, log: [], blocks: new Map(), snap: null }; levels.set(lvl, L); }
  return L;
}

function sanitizeState(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    lvl: clampInt(s.lvl, 0, 99),
    x: num(s.x), y: num(s.y), z: num(s.z), yaw: num(s.yaw),
    hp: clampInt(s.hp, 0, 9, 3),
    dead: !!s.dead,
    tool: clampInt(s.tool, 0, 2),
  };
}

// Нормализация операции мира от клиента (только проверенные поля)
function sanitizeOp(op, from) {
  if (!op || typeof op !== 'object') return null;
  if (op.op === 'add') {
    const cells = (Array.isArray(op.cells) ? op.cells : []).slice(0, 64).map(c => ({
      x: num(c.x), y: num(c.y), z: num(c.z), h: num(c.h, 1),
      kind: ['cube', 'half', 'ladder'].includes(c.kind) ? c.kind : 'cube',
      color: clampInt(c.color, 0, 0xffffff),
    }));
    if (!cells.length) return null;
    return { op: 'add', gid: clean(op.gid, 40), n: { x: num(op.n && op.n.x), z: num(op.n && op.n.z) }, cells, from };
  }
  if (op.op === 'rm') return { op: 'rm', gid: clean(op.gid, 40), from };
  if (op.op === 'take') return { op: 'take', i: clampInt(op.i, 0, 999), from };
  return null;
}

// Применяет операцию к состоянию уровня и добавляет в журнал
function applyWorldOp(L, op) {
  if (op.op === 'add') L.blocks.set(op.gid, op);
  else if (op.op === 'rm') L.blocks.delete(op.gid);
  L.seq++;
  L.log.push({ seq: L.seq, ...op });
  if (L.log.length > LOG_MAX) L.log.splice(0, L.log.length - LOG_MAX);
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

// Хост уровня: наименьший id среди активных игроков на этом уровне
function hostOf(lvl, now) {
  let host = null;
  for (const p of players.values()) {
    if (!p.state || p.state.lvl !== lvl || now - p.seen > STALE_MS) continue;
    if (host === null || p.id < host) host = p.id;
  }
  return host;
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
      p = { id: nextId++, name: 'Игрок', state: null, seen: now, inbox: [] };
      players.set(p.id, p);
    }
    p.name = clean(body.name, 16) || 'Игрок';
    p.seen = now;
    const st = sanitizeState(body.state);
    if (st) p.state = st;
    const lvl = p.state ? p.state.lvl : null;
    const L = lvl !== null ? getLevel(lvl) : null;

    // 1) операции мира от клиента
    if (L && Array.isArray(body.ops)) {
      for (const raw of body.ops.slice(0, 50)) {
        const op = sanitizeOp(raw, p.id);
        if (op) applyWorldOp(L, op);
      }
    }
    // 2) события для других игроков (урон, попадания по врагам у хоста)
    if (Array.isArray(body.evs)) {
      for (const e of body.evs.slice(0, 50)) {
        const target = players.get(Number(e && e.to));
        if (target && e.ev && typeof e.ev === 'object') {
          if (target.inbox.length < 200) target.inbox.push({ from: p.id, ...e.ev });
        }
      }
    }
    // 3) снимок врагов от хоста уровня
    if (L && body.snap && typeof body.snap === 'object' && hostOf(lvl, now) === p.id) {
      L.snap = { from: p.id, t: now, data: body.snap };
    }

    // ответ
    const host = lvl !== null ? hostOf(lvl, now) : null;
    const list = [];
    for (const o of players.values()) {
      if (o.id === p.id || !o.state) continue;
      list.push({ id: o.id, name: o.name, ...o.state });
    }
    const resp = { id: p.id, online: players.size, lvl, host, list, ev: p.inbox.splice(0) };

    if (L) {
      const since = clampInt(body.since, 0, 1e12, 0);
      resp.seq = L.seq;
      const oldest = L.log.length ? L.log[0].seq : L.seq + 1;
      if (since === 0 || since < oldest - 1) {
        // полный снимок мира: все блоки и все операции подбора
        const ops = [...L.blocks.values()].map(o => ({ op: 'add', gid: o.gid, n: o.n, cells: o.cells, from: o.from }));
        for (const e of L.log) if (e.op === 'take') ops.push({ op: 'take', i: e.i, from: e.from });
        resp.full = true;
        resp.ops = ops;
      } else {
        resp.full = false;
        resp.ops = L.log.filter(e => e.seq > since);
      }
      if (L.snap && p.id !== L.snap.from && now - L.snap.t < SNAP_STALE_MS) {
        resp.snap = L.snap.data;
        resp.snapAge = now - L.snap.t;
      }
    }
    sendJSON(res, 200, resp);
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

  const filePath = urlPath === '/' ? '/game.html' : urlPath;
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
