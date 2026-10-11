import { createHttpServer, createStore } from '../server/index.js';

/** Boots a real server on an ephemeral port. Nothing is mocked. */
export async function startTestServer(overrides = {}) {
  const store = createStore({
    overrides: { broadcastMinIntervalMs: 0, ...overrides },
    tickIntervalMs: 20,
  });
  const server = createHttpServer(store);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    store, server, base,
    async close() {
      store.stop();
      await new Promise((r) => server.close(r));
    },
  };
}

/** A real network client speaking the long-poll transport. */
export class TestClient {
  constructor(base, label = 'client') {
    this.base = base;
    this.label = label;
    this.cursor = 0;
    this.messages = [];
    this.connectionId = null;
    this.token = null;
    this.playerId = null;
    this.roomCode = null;
  }

  async connect() {
    const j = await this.get('/api/connect');
    this.connectionId = j.connectionId;
    return j;
  }

  async get(path) {
    const r = await fetch(this.base + path);
    if (!r.ok) throw new Error(`GET ${path} -> ${r.status}`);
    return r.json();
  }

  async send(message) {
    const r = await fetch(`${this.base}/api/rt/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: this.connectionId, message }),
    });
    if (!r.ok) throw new Error(`POST /api/rt/send -> ${r.status}`);
    const j = await r.json();
    if (j.reply) this.messages.push(j.reply);
    return j.reply;
  }

  async poll(timeoutMs = 100) {
    const r = await fetch(`${this.base}/api/rt/poll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: this.connectionId, cursor: this.cursor, timeoutMs }),
    });
    const j = await r.json();
    for (const m of j.messages || []) {
      if (m.seq > this.cursor) this.cursor = m.seq;
      this.messages.push(m);
    }
    return j.messages || [];
  }

  /** Poll until a message satisfies pred, or fail after timeoutMs. */
  async waitFor(pred, timeoutMs = 4000, what = 'message') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = this.messages.filter(pred);
      if (found.length) return found[found.length - 1];
      await this.poll(150);
    }
    throw new Error(`[${this.label}] timed out waiting for ${what}`);
  }

  async create(name) {
    const reply = await this.send({ type: 'createRoom', name });
    if (!reply?.ok) throw new Error(`createRoom failed: ${JSON.stringify(reply?.error)}`);
    this.token = reply.token; this.playerId = reply.playerId; this.roomCode = reply.roomCode;
    return reply;
  }

  async join(code, name, reconnectToken = null) {
    const reply = await this.send({ type: 'joinRoom', code, name, reconnectToken });
    if (!reply?.ok) throw new Error(`joinRoom failed: ${JSON.stringify(reply?.error)}`);
    this.token = reply.token; this.playerId = reply.playerId; this.roomCode = reply.roomCode;
    return reply;
  }

  action(actionId, payload = {}, actionUid = `${this.playerId}-${actionId}-${Math.random().toString(36).slice(2)}`) {
    return this.send({ type: 'action', actionId, payload, actionUid, token: this.token });
  }

  latestState() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'state' || (m.view && m.type === 'sync')) return m.view;
    }
    return null;
  }

  async state() {
    await this.waitFor((m) => m.type === 'state' || m.type === 'sync', 4000, 'a state broadcast');
    return this.latestState();
  }

  async latestResult() {
    return this.action;
  }

  /** Last actionResult for a given actionId. */
  resultFor(actionId) {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'actionResult' && m.actionId === actionId) return m;
    }
    return null;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Build a room with n players, all seated and marked ready. */
export async function buildRoom(base, n, { start = true, names = null } = {}) {
  const clients = [];
  const host = new TestClient(base, 'host');
  await host.connect();
  await host.create(names?.[0] || 'HOST');
  clients.push(host);
  for (let i = 1; i < n; i++) {
    const c = new TestClient(base, `p${i + 1}`);
    await c.connect();
    await c.join(host.roomCode, names?.[i] || `CREW-${i + 1}`);
    clients.push(c);
  }
  for (const c of clients) {
    await c.poll(100);
    await c.send({ type: 'ready', ready: true, token: c.token });
  }
  if (start) {
    const r = await host.send({ type: 'startRound', token: host.token });
    if (!r?.ok) throw new Error(`startRound failed: ${JSON.stringify(r?.error)}`);
  }
  return { host, clients, code: host.roomCode };
}

/** Wait until every client reports the PLAYING phase. */
export async function waitPlaying(clients, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await Promise.all(clients.map((c) => c.poll(120)));
    const states = clients.map((c) => c.latestState());
    if (states.every((s) => s?.shared?.phase === 'PLAYING')) return states;
  }
  throw new Error('timed out waiting for PLAYING');
}

/** Find the client staffing a given console id. */
export function clientWithConsole(clients, consoleId) {
  for (const c of clients) {
    const v = c.latestState();
    if (v?.private?.consoles?.some((x) => x.id === consoleId)) return c;
  }
  return null;
}
