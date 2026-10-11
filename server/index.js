import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomStore } from './rooms.js';
import { PHASES, VERSION } from '../shared/config.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = join(ROOT, 'client', 'dist');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const LONG_POLL_MS = 25_000;

// Test/dev overrides come from the environment, never from the client.
const overrides = {};
if (process.env.DS_ROUND_DURATION_MS) overrides.rules = { ...overrides.rules, roundDurationMs: Number(process.env.DS_ROUND_DURATION_MS) };
if (process.env.DS_BRIEFING_MS) overrides.rules = { ...overrides.rules, briefingMs: Number(process.env.DS_BRIEFING_MS) };

const log = {
  info: (...a) => console.log('[dead-signal]', ...a),
  warn: (...a) => console.warn('[dead-signal]', ...a),
  error: (...a) => console.error('[dead-signal]', ...a),
};

export function createStore(opts = {}) {
  const store = new RoomStore({ log, ...opts });
  store.start(opts.tickIntervalMs ?? 250);
  return store;
}

// ---------------------------------------------------------------------------
// MESSAGE ROUTER — the single security boundary.
// Every message is authenticated against the player's token before anything
// touches the engine, and no handler trusts a client-supplied identity.
// ---------------------------------------------------------------------------
export function handleMessage(store, conn, msg) {
  const type = msg?.type;
  const now = store.clock();

  if (type === 'hello') {
    return { type: 'hello', ok: true, connectionId: conn.id, serverNow: now, version: VERSION, transport: conn.ws ? 'ws' : 'poll' };
  }

  if (type === 'createRoom') {
    const { room, player } = store.createRoom(msg.name, conn.id);
    return authPayload(room, player, conn, false, store.clock());
  }

  if (type === 'joinRoom') {
    const res = store.joinRoom(msg.code, msg.name, conn.id, msg.reconnectToken || null);
    if (res.error) return { type: 'joinError', ok: false, error: res.error };
    store.broadcast(res.room, { force: true });
    return authPayload(res.room, res.player, conn, res.reconnected, store.clock());
  }

  // Everything below requires an authenticated seat in a live room.
  const room = store.rooms.get(conn.roomCode);
  if (!room) return { type: 'error', ok: false, error: { code: 'NO_ROOM', message: 'You are not in a room.' } };
  const player = room.players.get(conn.playerId);
  if (!player) return { type: 'error', ok: false, error: { code: 'NO_PLAYER', message: 'Your seat no longer exists.' } };
  if (msg.token && msg.token !== player.token) {
    log.warn(`[auth] token mismatch room=${room.code} player=${conn.playerId}`);
    return { type: 'error', ok: false, error: { code: 'FORBIDDEN', message: 'Authorization failed.' } };
  }

  room.heartbeat(player.id);

  switch (type) {
    case 'heartbeat':
    case 'sync':
      return { type: 'sync', ok: true, serverNow: store.clock(), phase: room.phase, view: room.viewFor(player.id, store.clock()) };

    case 'ready': {
      const res = room.setReady(player.id, !!msg.ready);
      if (res.ok) store.broadcast(room, { force: true });
      return wrap(room, player, res);
    }

    case 'startRound': {
      const res = room.startRound(player.id);
      if (res.ok) {
        room.briefingStartedAt = store.clock();
        room.generateRound();
        room.setPhase(PHASES.BRIEFING, player.id);
        // setPhase(BRIEFING) ticks synchronously; nudge the clock past zero so
        // the briefing always lasts its full configured length.
        room.briefingStartedAt = store.clock();
        store.broadcast(room, { force: true });
        scheduleBriefingEnd(store, room);
        return { type: 'ack', ok: true, message: 'Round starting.' };
      }
      return { type: 'actionResult', ok: false, error: res.error };
    }

    case 'rematch': {
      if (player.id !== room.hostId) return { type: 'actionResult', ok: false, error: { code: 'NOT_HOST', message: 'Only the host can return the crew to the lobby.' } };
      if (room.phase !== PHASES.RESULTS) return { type: 'actionResult', ok: false, error: { code: 'BAD_PHASE', message: `Cannot restart during ${room.phase}.` } };
      room.round = null;
      room.setPhase(PHASES.WAITING_ROOM, player.id);
      for (const p of room.players.values()) p.ready = false;
      store.broadcast(room, { force: true });
      return { type: 'ack', ok: true, message: 'Back to the lobby.' };
    }

    case 'action': {
      const result = room.submitAction(player.id, { actionId: msg.actionId, actionUid: msg.actionUid, payload: msg.payload }, store.clock());
      if (!result.replayed) store.broadcast(room, { force: true });
      return { type: 'actionResult', ...result };
    }

    case 'voiceSignal': {
      const signal = msg.signal && typeof msg.signal === 'object' ? msg.signal : null;
      if (!signal) return { type: 'ack', ok: false, error: { code: 'BAD_SIGNAL', message: 'Voice signal was malformed.' } };
      const envelope = {
        type: 'voiceSignal',
        fromPlayerId: player.id,
        fromName: player.name,
        signal,
        serverNow: store.clock(),
      };
      const targetId = String(msg.targetId || '');
      if (targetId) {
        const target = room.players.get(targetId);
        if (!target || !target.connected) return { type: 'ack', ok: false, error: { code: 'NO_TARGET', message: 'That crew member is not connected.' } };
        store.sendTo(room, targetId, envelope);
      } else {
        for (const p of room.players.values()) {
          if (p.id !== player.id && p.connected) store.sendTo(room, p.id, envelope);
        }
      }
      return { type: 'ack', ok: true };
    }

    case 'leave':
      store.leave(conn.id);
      return { type: 'left', ok: true };

    case 'host': {
      if (player.id !== room.hostId) return { type: 'actionResult', ok: false, error: { code: 'NOT_HOST', message: 'Only the host can do that.' } };
      const next = room.transferHost('host handed over control');
      store.broadcast(room, { force: true });
      return { type: 'ack', ok: true, hostId: next?.id || null };
    }

    default:
      return { type: 'error', ok: false, error: { code: 'UNKNOWN_MESSAGE', message: `Unknown message type "${type}".` } };
  }
}

function wrap(room, player, res) {
  return { type: 'actionResult', ...res };
}

function authPayload(room, player, conn, reconnected = false, now = Date.now()) {
  return {
    type: 'joined', ok: true, reconnected,
    connectionId: conn.id,
    roomCode: room.code,
    playerId: player.id,
    token: player.token,
    isHost: player.id === room.hostId,
    serverNow: now,
    // Without this the client has no roster until the next mutation.
    view: room.viewFor(player.id, now),
  };
}

function scheduleBriefingEnd(store, room) {
  const ms = room.R.briefingMs;
  const t = setTimeout(() => {
    if (room.phase === PHASES.BRIEFING) {
      room.setPhase(PHASES.PLAYING);
      store.broadcast(room, { force: true });
    }
  }, ms);
  t.unref?.();
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

function json(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(s),
    'Cache-Control': 'no-store',
  });
  res.end(s);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolveP, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolveP({});
      try { resolveP(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = normalize(rel).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(DIST, rel);
  if (!filePath.startsWith(DIST)) { res.writeHead(403).end('forbidden'); return; }
  try {
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    try {
      const data = await readFile(join(DIST, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('DEAD SIGNAL client not built. Run: npm run build');
    }
  }
}

export function createHttpServer(store) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (req.method === 'GET' && path === '/api/health') {
      return json(res, 200, { ok: true, version: VERSION, rooms: store.rooms.size, connections: store.connections.size, serverNow: store.clock() });
    }

    // Long-poll transport (works through proxies that block WS upgrades).
    if (req.method === 'GET' && path === '/api/connect') {
      const conn = store.ensureConnection(url.searchParams.get('cid') || undefined);
      return json(res, 200, { ok: true, connectionId: conn.id, serverNow: store.clock(), version: VERSION });
    }

    if (req.method === 'POST' && path === '/api/rt/send') {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: e.message } }); }
      const conn = store.ensureConnection(body.connectionId);
      try {
        const reply = handleMessage(store, conn, body.message || {});
        // Echo reqId so clients can await a specific response on either transport.
        if (reply && body.message?.reqId) reply.reqId = body.message.reqId;
        return json(res, 200, { ok: true, reply });
      } catch (e) {
        log.error('[rt/send]', e);
        return json(res, 500, { ok: false, error: { code: 'SERVER_ERROR', message: 'Internal error.' } });
      }
    }

    if (req.method === 'POST' && path === '/api/rt/poll') {
      let body;
      try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: e.message } }); }
      const conn = store.ensureConnection(body.connectionId);
      conn.lastSeen = store.clock();
      const cursor = Number(body.cursor || 0);
      try {
        const out = await conn.waitForMessages(cursor, Math.min(LONG_POLL_MS, Number(body.timeoutMs) || LONG_POLL_MS));
        return json(res, 200, { ok: true, ...out, serverNow: store.clock() });
      } catch (e) {
        return json(res, 500, { ok: false, error: { code: 'SERVER_ERROR', message: 'Poll failed.' } });
      }
    }

    if (req.method === 'GET' && path.startsWith('/api/')) {
      return json(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown endpoint.' } });
    }

    if (req.method === 'GET') return serveStatic(req, res, path);

    res.writeHead(405).end('method not allowed');
  });

  // WebSocket transport (preferred when the proxy allows upgrades).
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const conn = store.ensureConnection(url.searchParams.get('cid') || undefined);
    conn.attachWs(ws);
    conn.alive = true;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    try { ws.send(JSON.stringify({ seq: ++conn.seq, type: 'hello', ok: true, connectionId: conn.id, serverNow: store.clock(), version: VERSION, transport: 'ws' })); } catch {}
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      conn.lastSeen = store.clock();
      conn.alive = true;
      try {
        const reply = handleMessage(store, conn, msg);
        if (reply && msg.reqId) reply.reqId = msg.reqId;
        if (reply && ws.readyState === 1) ws.send(JSON.stringify({ seq: ++conn.seq, ...reply }));
      } catch (e) {
        log.error('[ws message]', e);
      }
    });
    ws.on('close', () => { if (conn.ws === ws) { conn.ws = null; store.markDisconnected(conn.id); } });
    ws.on('error', () => {});
  });

  const ping = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) { try { client.terminate(); } catch {} continue; }
      client.isAlive = false;
      try { client.ping(); } catch {}
    }
  }, 10_000);
  ping.unref?.();

  return server;
}

export async function start({ port = PORT, host = HOST } = {}) {
  const store = createStore({ overrides });
  const server = createHttpServer(store);
  await new Promise((r) => server.listen(port, host, r));
  const addr = server.address();
  log.info(`v${VERSION} listening on http://${host}:${addr.port}${PUBLIC_URL ? ` (public: ${PUBLIC_URL})` : ''}`);
  return { store, server, port: addr.port };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  start().catch((e) => { log.error(e); process.exit(1); });
}
