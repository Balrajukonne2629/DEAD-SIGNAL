// =============================================================================
// Transport layer. WebSocket first, automatic HTTP long-poll fallback.
//
// The client never decides anything: it sends intents and renders whatever the
// server sends back. Countdowns are derived from server timestamps plus a
// measured clock offset, never from a locally decremented counter.
// =============================================================================

const LS_KEY = 'dead-signal.reconnect';

export function loadReconnectHint() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { return null; }
}
export function saveReconnectHint(hint) {
  try {
    if (hint) localStorage.setItem(LS_KEY, JSON.stringify(hint));
    else localStorage.removeItem(LS_KEY);
  } catch { /* storage disabled */ }
}
export function loadName() {
  try { return localStorage.getItem('dead-signal.name') || ''; } catch { return ''; }
}
export function saveName(name) {
  try { localStorage.setItem('dead-signal.name', name); } catch {}
}

let seq = 0;
const nextReqId = () => `r${++seq}`;

export class Net {
  constructor() {
    this.connectionId = null;
    this.ws = null;
    this.transport = 'none';
    this.cursor = 0;
    this.offset = 0;              // serverNow - clientNow
    this.pending = new Map();     // reqId -> {resolve, timer}
    this.listeners = new Set();
    this.polling = false;
    this.closed = false;
  }

  onMessage(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(msg) {
    if (msg?.serverNow) this.offset = msg.serverNow - Date.now();
    for (const fn of this.listeners) {
      try { fn(msg); } catch (e) { console.error('[net] listener', e); }
    }
  }

  now() { return Date.now() + this.offset; }

  async connect() {
    const res = await fetch('/api/connect');
    if (!res.ok) throw new Error(`connect failed: ${res.status}`);
    const j = await res.json();
    this.connectionId = j.connectionId;
    if (j.serverNow) this.offset = j.serverNow - Date.now();

    // Try the socket, but do not depend on it: some proxies block upgrades.
    await new Promise((resolve) => {
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      try {
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        const ws = new WebSocket(`${proto}://${location.host}/ws?cid=${encodeURIComponent(this.connectionId)}`);
        this.ws = ws;
        const giveUp = setTimeout(() => {
          if (ws.readyState !== 1) { try { ws.close(); } catch {} done(); }
        }, 2500);
        ws.onopen = () => {
          clearTimeout(giveUp);
          this.transport = 'ws';
          this.polling = false;
          done();
        };
        ws.onmessage = (e) => this.receive(e.data);
        ws.onclose = () => {
          if (this.transport === 'ws') { this.transport = 'poll'; this.startPolling(); }
          this.ws = null;
        };
        ws.onerror = () => {};
      } catch { done(); }
    });

    if (this.transport !== 'ws') { this.transport = 'poll'; this.startPolling(); }
    return { connectionId: this.connectionId, transport: this.transport };
  }

  receive(raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (msg.seq) this.cursor = Math.max(this.cursor, msg.seq);
    if (msg.reqId && this.pending.has(msg.reqId)) {
      const p = this.pending.get(msg.reqId);
      this.pending.delete(msg.reqId);
      clearTimeout(p.timer);
      p.resolve(msg);
    }
    this.emit(msg);
  }

  startPolling() {
    if (this.polling || this.closed) return;
    this.polling = true;
    const loop = async () => {
      while (this.polling && !this.closed) {
        try {
          const res = await fetch('/api/rt/poll', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ connectionId: this.connectionId, cursor: this.cursor, timeoutMs: 25000 }),
          });
          const j = await res.json();
          if (j.serverNow) this.offset = j.serverNow - Date.now();
          for (const m of j.messages || []) this.receive(m);
        } catch (e) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    };
    loop();
  }

  /** Send an intent and await its authoritative reply. */
  send(message, timeoutMs = 12000) {
    const reqId = nextReqId();
    const payload = { ...message, reqId };

    if (this.transport === 'ws' && this.ws?.readyState === 1) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending.has(reqId)) {
            this.pending.delete(reqId);
            reject(new Error('request timed out'));
          }
        }, timeoutMs);
        this.pending.set(reqId, { resolve, timer });
        try { this.ws.send(JSON.stringify(payload)); }
        catch (e) { this.pending.delete(reqId); clearTimeout(timer); reject(e); }
      });
    }

    return fetch('/api/rt/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: this.connectionId, message: payload }),
    }).then(async (r) => {
      const j = await r.json();
      if (j.reply) this.receive(j.reply);
      return j.reply;
    });
  }

  close() {
    this.closed = true;
    this.polling = false;
    try { this.ws?.close(); } catch {}
  }
}
