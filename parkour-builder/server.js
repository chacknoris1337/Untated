// Parkour Builder: локальный сервер игры + мультиплеер (WebSocket) без внешних зависимостей.
// Запуск:  node server.js            (порт 8080, или PORT=xxxx node server.js)
// Раздаёт game.html и принимает WebSocket на пути /ws.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const TICK_MS = 100;        // рассылка состояний 10 раз в секунду
const STALE_MS = 5000;      // игрок без обновлений дольше 5 с считается отключившимся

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

// ---------- HTTP: статика ----------
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/game.html';
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Не найдено'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- WebSocket: минимальная реализация (текстовые кадры) ----------
const clients = new Map();   // id -> client
let nextId = 1;

function sendText(client, obj) {
  if (client.closed) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x81, len]);
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6); }
  client.socket.write(Buffer.concat([header, payload]));
}

function closeClient(client) {
  if (client.closed) return;
  client.closed = true;
  clients.delete(client.id);
  try { client.socket.end(); } catch (e) { /* ignore */ }
}

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').slice(0, max);
}
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

function handleMessage(client, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'hello') {
    client.name = clean(msg.name, 16) || 'Игрок';
    sendText(client, { t: 'hello', id: client.id });
  } else if (msg.t === 'st') {
    client.state = {
      lvl: Math.max(0, Math.min(99, Math.floor(num(msg.lvl)))),
      x: num(msg.x), y: num(msg.y), z: num(msg.z), yaw: num(msg.yaw),
      hp: Math.max(0, Math.min(9, Math.floor(num(msg.hp, 3)))),
      dead: !!msg.dead,
      tool: Math.max(0, Math.min(2, Math.floor(num(msg.tool)))),
    };
    client.seen = Date.now();
  }
}

// Разбор входящих кадров клиента (всегда маскированы)
function onData(client, chunk) {
  client.buf = Buffer.concat([client.buf, chunk]);
  while (client.buf.length >= 2) {
    const b0 = client.buf[0], b1 = client.buf[1];
    const op = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let off = 2;
    if (len === 126) { if (client.buf.length < 4) return; len = client.buf.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (client.buf.length < 10) return; len = client.buf.readUInt32BE(6); off = 10; }
    if (len > 65536) { closeClient(client); return; }   // слишком большой кадр
    const maskLen = masked ? 4 : 0;
    if (client.buf.length < off + maskLen + len) return;
    let payload = client.buf.subarray(off + maskLen, off + maskLen + len);
    if (masked) {
      const mask = client.buf.subarray(off, off + 4);
      payload = Buffer.from(payload);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }
    client.buf = client.buf.subarray(off + maskLen + len);

    if (op === 0x1) {                       // текст
      let msg = null;
      try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { /* игнор */ }
      handleMessage(client, msg);
    } else if (op === 0x8) {                // закрытие
      closeClient(client); return;
    } else if (op === 0x9) {                // ping -> pong
      client.socket.write(Buffer.from([0x8a, 0x00]));
    }
  }
}

server.on('upgrade', (req, socket) => {
  if ((req.url || '').split('?')[0] !== '/ws' || !req.headers['sec-websocket-key']) {
    socket.destroy(); return;
  }
  const accept = crypto.createHash('sha1')
    .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);
  const client = { id: nextId++, socket, buf: Buffer.alloc(0), name: 'Игрок', state: null, seen: Date.now(), closed: false };
  clients.set(client.id, client);
  socket.on('data', chunk => onData(client, chunk));
  socket.on('error', () => closeClient(client));
  socket.on('close', () => closeClient(client));
});

// Рассылка списка игроков всем подключённым
setInterval(() => {
  const now = Date.now();
  const list = [];
  for (const c of clients.values()) {
    if (!c.state || now - c.seen > STALE_MS) continue;
    list.push({ id: c.id, name: c.name, ...c.state });
  }
  for (const c of clients.values()) {
    if (c.closed) continue;
    sendText(c, { t: 'players', online: clients.size, list: list.filter(p => p.id !== c.id) });
  }
}, TICK_MS);

server.listen(PORT, HOST, () => {
  console.log(`Parkour Builder: http://localhost:${PORT}/game.html  (WebSocket: /ws)`);
});
