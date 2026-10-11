import { Engine } from './engine.js';
import { PHASES, RULES } from '../shared/config.js';
import { generateRoomCode, normalizeCode, isValidCode, newId } from '../shared/ids.js';

// =============================================================================
// ROOM STORE — rooms, connections, presence, host transfer, reconnection.
// The Engine owns the rules; this owns the plumbing around many rooms.
// =============================================================================

export class Connection {
  constructor(id) {
    this.id = id;
    this.ws = null;
    this.roomCode = null;
    this.playerId = null;
    this.seq = 0;
    this.buffer = [];          // long-poll backlog
    this.waiters = [];         // pending long-poll resolvers
    this.lastSeen = Date.now();
    this.alive = true;
  }

  attachWs(ws) {
    this.ws = ws;
    this.buffer = [];          // WS takes over delivery
    this.waiters.splice(0).forEach((w) => w({ messages: [], seq: this.seq }));
  }

  send(msg) {
    const payload = JSON.stringify({ seq: ++this.seq, ...msg });
    if (this.ws && this.ws.readyState === 1) {
      try { this.ws.send(payload); return; } catch { /* fall through to polling */ }
    }
    this.buffer.push({ seq: this.seq, ...msg });
    if (this.buffer.length > 300) this.buffer.splice(0, this.buffer.length - 300);
    this.flushWaiters();
  }

  flushWaiters() {
    if (!this.waiters.length) return;
    const entry = this.waiters.shift();
    entry.resolve(this.drain(entry.cursor));
  }

  drain(cursor) {
    const messages = this.buffer.filter((m) => m.seq > cursor);
    this.buffer = this.buffer.filter((m) => m.seq > (messages.length ? messages[messages.length - 1].seq : cursor));
    return { messages, seq: this.seq };
  }

  waitForMessages(cursor, timeoutMs) {
    const immediate = this.buffer.filter((m) => m.seq > cursor);
    if (immediate.length) return Promise.resolve(this.drain(cursor));
    return new Promise((resolve) => {
      let timer = null;
      const settle = (value) => {
        if (timer) clearTimeout(timer);
        timer = null;
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve(value);
      };
      const entry = { cursor, resolve: settle };
      this.waiters.push(entry);
      timer = setTimeout(() => settle({ messages: [], seq: this.seq, timeout: true }), timeoutMs);
    });
  }
}

export class RoomStore {
  constructor({ log = console, clock = () => Date.now(), overrides = {} } = {}) {
    this.rooms = new Map();
    this.connections = new Map();
    this.log = log;
    this.clock = clock;
    this.overrides = overrides;
    this.tickInterval = null;
    this.broadcastMinIntervalMs = overrides.broadcastMinIntervalMs ?? 500;
  }

  start(intervalMs = 250) {
    if (this.tickInterval) return;
    this.tickInterval = setInterval(() => this.tick(), intervalMs);
    this.tickInterval.unref?.();
  }

  stop() {
    if (this.tickInterval) clearInterval(this.tickInterval);
    this.tickInterval = null;
  }

  takenCodes() { return new Set(this.rooms.keys()); }

  ensureConnection(connectionId) {
    const id = connectionId || newId('cn');
    let c = this.connections.get(id);
    if (!c) { c = new Connection(id); this.connections.set(id, c); }
    c.lastSeen = this.clock();
    return c;
  }

  createRoom(name, connectionId) {
    const conn = this.ensureConnection(connectionId);
    const code = generateRoomCode(this.takenCodes());
    const engine = new Engine({
      code, hostName: name, hostToken: null, hostConnectionId: conn.id,
      log: this.log, clock: this.clock, overrides: this.overrides,
    });
    this.rooms.set(code, engine);
    conn.roomCode = code;
    conn.playerId = engine.hostId;
    engine.players.get(engine.hostId).connectionId = conn.id;
    this.log.info?.(`[room] created ${code} host=${engine.hostId}`);
    return { room: engine, player: engine.players.get(engine.hostId), connection: conn };
  }

  joinRoom(code, name, connectionId, reconnectToken = null) {
    const norm = normalizeCode(code);
    if (!isValidCode(norm)) {
      return { error: { code: 'INVALID_CODE', message: `Room codes are ${RULES.roomCodeLength} characters (A–Z, 2–9). "${code || ''}" is not valid.` } };
    }
    const room = this.rooms.get(norm);
    if (!room) return { error: { code: 'NO_ROOM', message: `No room with code ${norm}. Check the code and try again.` } };
    const conn = this.ensureConnection(connectionId);

    // Reconnect: same room + valid token restores the original seat.
    if (reconnectToken) {
      const existing = [...room.players.values()].find((p) => p.token === reconnectToken);
      if (existing) {
        room.setConnected(existing.id, true, conn.id);
        conn.roomCode = norm;
        conn.playerId = existing.id;
        this.log.info?.(`[room] ${norm} reconnect player=${existing.id}`);
        return { room, player: existing, connection: conn, reconnected: true };
      }
    }

    if (room.phase === PHASES.PLAYING || room.phase === PHASES.BRIEFING) {
      return { error: { code: 'IN_PROGRESS', message: 'That round has already started. Wait for the crew to return to the lobby.' } };
    }
    if (room.players.size >= room.R.maxPlayers) {
      return { error: { code: 'ROOM_FULL', message: `Room ${norm} is full (${room.R.maxPlayers} players max).` } };
    }
    const res = room.addPlayer(name, conn.id);
    if (res.error) return { error: res.error };
    conn.roomCode = norm;
    conn.playerId = res.player.id;
    this.log.info?.(`[room] ${norm} join player=${res.player.id} name=${res.player.name}`);
    return { room, player: res.player, connection: conn };
  }

  leave(connectionId) {
    const conn = this.connections.get(connectionId);
    if (!conn) return { ok: true };
    const room = this.rooms.get(conn.roomCode);
    if (room && conn.playerId) {
      room.removePlayer(conn.playerId, 'left');
      if (room.players.size === 0) {
        this.rooms.delete(room.code);
        this.log.info?.(`[room] ${room.code} closed (empty)`);
      } else this.broadcast(room, { force: true });
    }
    conn.roomCode = null;
    conn.playerId = null;
    return { ok: true };
  }

  /** A dropped transport marks the seat disconnected but keeps it for rejoin. */
  markDisconnected(connectionId) {
    const conn = this.connections.get(connectionId);
    if (!conn) return;
    conn.alive = false;
    const room = this.rooms.get(conn.roomCode);
    if (room && conn.playerId) {
      room.setConnected(conn.playerId, false);
      this.broadcast(room, { force: true });
    }
  }

  tick() {
    const now = this.clock();
    for (const [code, room] of [...this.rooms]) {
      const phaseBefore = room.phase;
      room.tick(now);
      const phaseChanged = room.phase !== phaseBefore;

      // Presence sweep.
      for (const p of room.players.values()) {
        const conn = this.connections.get(p.connectionId);
        const silent = now - p.lastSeen;
        if (p.connected && (!conn || !conn.alive || silent > RULES.presence.disconnectAfterMs)) {
          room.setConnected(p.id, false);
        }
        if (!p.connected) {
          const limit = room.phase === PHASES.PLAYING || room.phase === PHASES.BRIEFING
            ? RULES.presence.keepDuringPlayMs : RULES.presence.pruneAfterMs;
          if (now - p.lastSeen > limit) {
            room.removePlayer(p.id, 'was removed after disconnecting from');
          }
        }
      }
      if (room.players.size === 0) { this.rooms.delete(code); continue; }

      if (phaseChanged) this.broadcast(room, { force: true });
      else if (room.phase === PHASES.PLAYING || room.broadcastPending) this.broadcast(room);
    }
  }

  broadcast(room, { force = false } = {}) {
    const now = this.clock();
    // The countdown is derived client-side from server timestamps, so PLAYING
    // only needs a throttled stream. Outside PLAYING nothing else refreshes the
    // view, so lobby mutations must always be delivered — never rate-limited.
    const throttled = !force && room.phase === PHASES.PLAYING;
    if (throttled && now - (room.lastBroadcastAt || 0) < this.broadcastMinIntervalMs) {
      room.broadcastPending = true;
      return;
    }
    room.lastBroadcastAt = now;
    room.broadcastPending = false;
    for (const p of room.players.values()) {
      if (!p.connected || !p.connectionId) continue;
      const conn = this.connections.get(p.connectionId);
      if (!conn) continue;
      conn.send({ type: 'state', view: room.viewFor(p.id, now) });
    }
  }

  sendTo(room, playerId, msg) {
    const p = room.players.get(playerId);
    if (!p?.connectionId) return;
    this.connections.get(p.connectionId)?.send(msg);
  }
}
