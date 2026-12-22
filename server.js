import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Msg, Role, BUTTONS } from './public/shared/protocol.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const ROOTS = [
  ['/vendor/three/', path.join(DIR, 'node_modules/three/')],
  ['/vendor/bvh/', path.join(DIR, 'node_modules/three-mesh-bvh/')],
  ['/', path.join(DIR, 'public/')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.css': 'text/css' };

// «Мережа» = спільна публічна адреса (IPv4) або префікс /64 (IPv6); локальні адреси вважаються однією мережею.
function network(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().replace(/^::ffff:/, '');
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|::1$|fe80:|f[cd])/i.test(ip)) return 'lan';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

const server = http.createServer(async (req, res) => {
  try {
    let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') url = '/index.html';
    if (url === '/c') url = '/controller.html';
    const [prefix, root] = ROOTS.find(([p]) => url.startsWith(p));
    const file = path.join(root, url.slice(prefix.length));
    if (!file.startsWith(root)) throw new Error('forbidden');
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const etag = `"${info.size}-${info.mtimeMs | 0}"`;
    if (req.headers['if-none-match'] === etag) return res.writeHead(304).end();
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': info.size, ETag: etag, 'Cache-Control': 'no-cache' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

const rooms = new Map(); // code → { peers: {host,left,right}, tokens: {}, emptySince }
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { let c; do c = Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(''); while (rooms.has(c)); return c; };
const newToken = () => crypto.randomBytes(12).toString('hex');
const send = (ws, m) => { if (ws?.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(JSON.stringify(m)); };
const fail = (ws, code, message) => send(ws, { t: Msg.ERROR, code, message });

function attach(ws, room, code, role) {
  const old = room.peers[role];
  if (old && old !== ws) { old.meta = null; old.close(4000, 'replaced'); }
  room.peers[role] = ws; ws.meta = { code, role }; room.emptySince = null;
  if (role !== Role.HOST) send(room.peers.host, { t: Msg.PEER, role, online: true });
}

const waiting = new Map(); // вільні телефони: id → ws
function sendNearby(room) {
  send(room.peers.host, { t: Msg.NEARBY, phones: [...waiting.values()].filter((w) => w.lobby.net === room.net).map(({ lobby }) => ({ id: lobby.id, name: lobby.name })) });
}
const notifyHosts = (net) => { for (const room of rooms.values()) if (room.net === net) sendNearby(room); };
function leaveLobby(ws) {
  if (!ws.lobby || !waiting.delete(ws.lobby.id)) return;
  notifyHosts(ws.lobby.net);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
wss.on('connection', (ws, req) => {
  ws.alive = true; ws.fails = 0;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === Msg.LOBBY) {
      if (ws.meta || (!ws.lobby && waiting.size >= 200)) return;
      ws.lobby ??= { id: newToken(), net: network(req) };
      ws.lobby.name = String(m.name || 'Телефон').slice(0, 30);
      waiting.set(ws.lobby.id, ws);
      return notifyHosts(ws.lobby.net);
    }
    if (m.t === Msg.CREATE) {
      let code = String(m.code || '').toUpperCase(), room = rooms.get(code);
      if (!room || room.tokens.host !== m.token) {
        if (rooms.size >= 500) return fail(ws, 'full', 'Сервер переповнений');
        // після перезапуску сервера хост повертає свій старий код, щоб телефони перепідключились
        code = /^[A-Z2-9]{4}$/.test(code) && !rooms.has(code) && m.token ? code : newCode();
        room = { peers: {}, tokens: { host: /^[a-f0-9]{24}$/.test(m.token) ? m.token : newToken() }, emptySince: null };
        rooms.set(code, room);
      }
      room.net = network(req);
      attach(ws, room, code, Role.HOST);
      send(ws, { t: Msg.CREATED, code, token: room.tokens.host });
      for (const r of [Role.LEFT, Role.RIGHT]) send(ws, { t: Msg.PEER, role: r, online: !!room.peers[r] });
      sendNearby(room);
      return;
    }
    if (m.t === Msg.JOIN) {
      const code = String(m.code || '').toUpperCase(), room = rooms.get(code), role = m.role;
      if (role !== Role.LEFT && role !== Role.RIGHT) return fail(ws, 'role', 'Невідома роль');
      if (!room) { if (++ws.fails > 8) ws.close(); return fail(ws, 'no-room', 'Кімнату не знайдено'); }
      if (room.peers[role] && room.tokens[role] !== m.token) return fail(ws, 'taken', 'Ця рука вже зайнята');
      room.tokens[role] = room.tokens[role] === m.token && m.token ? m.token : newToken();
      leaveLobby(ws);
      attach(ws, room, code, role);
      return send(ws, { t: Msg.JOINED, code, role, token: room.tokens[role] });
    }

    const meta = ws.meta, room = meta && rooms.get(meta.code);
    if (!room) return;
    if (m.t === Msg.PONG) {
      const ms = Math.round(performance.now() - m.ts);
      if (ms >= 0 && ms < 30000) {
        const msg = { t: Msg.RTT, role: meta.role, ms };
        send(ws, msg); if (meta.role !== Role.HOST) send(room.peers.host, msg);
      }
    } else if (meta.role === Role.HOST) {
      if (m.t === Msg.ASSIGN) {
        const phone = waiting.get(m.id);
        if (!phone || phone.lobby.net !== room.net || (m.role !== Role.LEFT && m.role !== Role.RIGHT)) return;
        leaveLobby(phone);
        room.tokens[m.role] = newToken();
        attach(phone, room, meta.code, m.role);
        return send(phone, { t: Msg.JOINED, code: meta.code, role: m.role, token: room.tokens[m.role] });
      }
      if (![Msg.STATE, Msg.CALIBRATE, Msg.HAPTIC].includes(m.t)) return;
      for (const r of [Role.LEFT, Role.RIGHT]) if (!m.role || m.role === r) send(room.peers[r], m);
    } else if (m.t === Msg.INPUT) {
      if (Array.isArray(m.q) && m.q.length === 4 && m.q.every(Number.isFinite))
        send(room.peers.host, { t: m.t, role: meta.role, s: m.s | 0, q: m.q });
    } else if (m.t === Msg.BTN && BUTTONS.includes(m.b)) {
      send(room.peers.host, { t: m.t, role: meta.role, b: m.b, d: m.d ? 1 : 0 });
    }
  });
  ws.on('close', () => {
    leaveLobby(ws);
    const meta = ws.meta, room = meta && rooms.get(meta.code);
    if (!room || room.peers[meta.role] !== ws) return;
    delete room.peers[meta.role];
    if (meta.role !== Role.HOST) send(room.peers.host, { t: Msg.PEER, role: meta.role, online: false });
    if (!Object.keys(room.peers).length) room.emptySince = Date.now();
  });
});

setInterval(() => { for (const ws of wss.clients) send(ws, { t: Msg.PING, ts: performance.now() }); }, 1000);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
  for (const [code, r] of rooms) if (r.emptySince && Date.now() - r.emptySince > 10 * 60_000) rooms.delete(code);
}, 5000);

server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
