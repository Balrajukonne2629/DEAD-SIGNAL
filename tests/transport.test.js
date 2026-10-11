import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startTestServer, TestClient, sleep } from './helpers.js';
import { ACTIONS } from '../shared/config.js';
for (const d of Object.values(ACTIONS)) d.cooldownMs = 0;

const FAST = { rules: { briefingMs: 80, repair: { diagnosisPlayerCooldownMs: 0, repairPlayerCooldownMs: 0, diagnosisSystemGapMs: 0 } } };

/** A minimal WebSocket client — the transport real browsers use. */
class WsClient {
  constructor(base) {
    this.base = base;
    this.messages = [];
    this.waiters = [];
    this.token = null;
    this.playerId = null;
    this.connectionId = null;
  }

  async open() {
    const url = this.base.replace(/^http/, 'ws') + '/ws';
    // Listeners must be attached before the socket can deliver anything: the
    // server sends `hello` in the same tick as the upgrade completes.
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        this.messages.push(m);
        if (m.connectionId) this.connectionId = m.connectionId;
        this.waiters.splice(0).forEach((w) => w());
      });
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    await this.waitFor((m) => m.type === 'hello', 3000, 'hello');
    return this;
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  async waitFor(pred, timeoutMs = 4000, what = 'message') {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.messages.filter(pred).pop();
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`ws timed out waiting for ${what}`);
      await new Promise((res) => {
        this.waiters.push(res);
        setTimeout(res, 60);
      });
    }
  }

  async create(name) {
    this.send({ type: 'createRoom', name });
    const r = await this.waitFor((m) => m.type === 'joined', 4000, 'joined');
    assert.equal(r.ok, true, JSON.stringify(r.error));
    this.token = r.token; this.playerId = r.playerId; this.roomCode = r.roomCode;
    return r;
  }

  async join(code, name, reconnectToken = null) {
    this.send({ type: 'joinRoom', code, name, reconnectToken });
    const r = await this.waitFor((m) => m.type === 'joined' || m.type === 'joinError', 4000, 'joined');
    assert.equal(r.ok, true, JSON.stringify(r.error));
    this.token = r.token; this.playerId = r.playerId; this.roomCode = r.roomCode;
    return r;
  }

  async action(actionId, payload = {}) {
    this.send({ type: 'action', actionId, payload, actionUid: `${this.playerId}-${actionId}-${Math.random()}`, token: this.token });
    return this.waitFor((m) => m.type === 'actionResult' && m.actionId === actionId, 4000, actionId);
  }

  view() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.view) return m.view;
    }
    return null;
  }

  async phase(p, timeoutMs = 6000) {
    await this.waitFor((m) => m.view?.shared?.phase === p, timeoutMs, `phase ${p}`);
    // Return the latest view, not the frame that happened to match.
    return this.view();
  }

  close() { try { this.ws.close(); } catch {} }
}

const open = [];
const track = (c) => { open.push(c); return c; };
const closeAll = () => { while (open.length) { try { open.pop().close(); } catch {} } };

test('websocket transport: hello, create, join and realtime state', async () => {
  const t = await startTestServer(FAST);
  try {
    const a = await track(new WsClient(t.base)).open();
    await a.create('WS-HOST');
    assert.ok(a.connectionId, 'no connection id from hello');

    const b = await track(new WsClient(t.base)).open();
    await b.join(a.roomCode, 'WS-SECOND');

    // The host must see the new player pushed over the socket.
    const seen = await a.waitFor((m) => m.view?.shared?.roster?.some((p) => p.name === 'WS-SECOND'), 4000, 'roster push');
    assert.equal(seen.view.shared.roster.length, 2);
  } finally { closeAll(); await t.close(); }
});

test('websocket transport: a full round is playable end to end', async () => {
  const t = await startTestServer(FAST);
  try {
    const a = await track(new WsClient(t.base)).open();
    await a.create('WS-HOST');
    const b = await track(new WsClient(t.base)).open();
    await b.join(a.roomCode, 'WS-SECOND');

    for (const c of [a, b]) { c.send({ type: 'ready', ready: true, token: c.token }); }
    // Wait until both ready flags have actually landed before starting.
    await a.waitFor((m) => m.view?.shared?.roster?.every((p) => p.ready), 4000, 'both ready');
    a.send({ type: 'startRound', token: a.token });
    const ack = await a.waitFor((m) => m.type === 'ack' || (m.type === 'actionResult' && m.error), 4000, 'start ack');
    assert.equal(ack.error, undefined, `startRound rejected: ${JSON.stringify(ack.error)}`);
    await a.phase('PLAYING');
    await b.phase('PLAYING');

    const va = a.view(), vb = b.view();
    assert.equal(va.shared.station.endsAt, vb.shared.station.endsAt, 'clients disagree on the official end time');
    assert.equal(va.shared.station.seed, vb.shared.station.seed);

    // Solve the round using only what each socket was told.
    const room = t.store.rooms.get(a.roomCode).round;
    for (const systemId of room.criticalIds) {
      a.send({ type: 'action', actionId: 'diagnose', payload: { systemId, modeId: room.systems[systemId].modeId }, actionUid: `d-${systemId}`, token: a.token });
      await a.waitFor((m) => m.type === 'actionResult' && m.actionId === 'diagnose', 4000, 'diagnose');
    }
    await sleep(150);
    const reqs = {};
    for (const c of [a, b]) {
      for (const r of c.view()?.private?.requirements || []) reqs[`${r.systemId}:${r.paramKey}`] = r.value;
    }
    const { FAULT_BY_ID, SYSTEM_BY_ID } = await import('../shared/config.js');
    for (const systemId of room.criticalIds) {
      const fault = FAULT_BY_ID[room.systems[systemId].modeId];
      const values = Object.fromEntries(fault.params.map((p) => [p.key, reqs[`${systemId}:${p.key}`]]));
      const control = SYSTEM_BY_ID[systemId].control;
      const who = [a, b].find((c) => c.view().private.consoles.some((x) => x.id === control));
      assert.ok(who, `nobody on the socket holds ${control}`);
      who.send({ type: 'action', actionId: 'repair', payload: { systemId, values }, actionUid: `r-${systemId}`, token: who.token });
      const res = await who.waitFor((m) => m.type === 'actionResult' && m.actionId === 'repair', 4000, 'repair');
      assert.equal(res.ok, true, JSON.stringify(res.error));
    }
    await a.phase('RESULTS', 8000);
    await b.phase('RESULTS', 8000);
    assert.equal(a.view().shared.result.outcome, 'VICTORY');
    assert.equal(b.view().shared.result.outcome, 'VICTORY');
  } finally { closeAll(); await t.close(); }
});

test('websocket transport: closing the socket marks the seat disconnected, reconnect restores it', async () => {
  const t = await startTestServer(FAST);
  try {
    const a = await track(new WsClient(t.base)).open();
    await a.create('WS-HOST');
    const b = await track(new WsClient(t.base)).open();
    const bj = await b.join(a.roomCode, 'WS-DROPPER');

    b.close();
    const gone = await a.waitFor((m) => m.view?.shared?.roster?.find((p) => p.name === 'WS-DROPPER')?.connected === false, 6000, 'disconnect');
    assert.ok(gone, 'the crew was never told the player dropped');

    // Reconnect over a fresh socket with the saved token: same seat, no duplicate.
    const c = await track(new WsClient(t.base)).open();
    const cj = await c.join(a.roomCode, 'WHATEVER', bj.token);
    assert.equal(cj.reconnected, true);
    assert.equal(cj.playerId, bj.playerId);
    const back = await a.waitFor((m) => m.view?.shared?.roster?.length === 2
      && m.view.shared.roster.every((p) => p.connected), 6000, 'reconnect');
    assert.equal(back.view.shared.roster.length, 2, 'reconnect duplicated the seat');
  } finally { closeAll(); await t.close(); }
});

test('both transports can share one room', async () => {
  const t = await startTestServer(FAST);
  try {
    const ws = await track(new WsClient(t.base)).open();
    await ws.create('WS-HOST');

    const poll = new TestClient(t.base, 'poll');
    await poll.connect();
    await poll.join(ws.roomCode, 'POLL-JOINER');

    const seen = await ws.waitFor((m) => m.view?.shared?.roster?.some((p) => p.name === 'POLL-JOINER'), 4000, 'cross-transport roster');
    assert.equal(seen.view.shared.roster.length, 2);

    for (const c of [ws]) c.send({ type: 'ready', ready: true, token: c.token });
    await poll.send({ type: 'ready', ready: true, token: poll.token });
    ws.send({ type: 'startRound', token: ws.token });
    await ws.phase('PLAYING');
    const pv = await poll.waitFor((m) => m.view?.shared?.phase === 'PLAYING', 6000, 'poll client PLAYING');
    assert.equal(pv.view.shared.station.endsAt, ws.view().shared.station.endsAt,
      'the two transports disagree on the official countdown');
  } finally { closeAll(); await t.close(); }
});

test('voice signaling is relayed only inside the room', async () => {
  const t = await startTestServer(FAST);
  try {
    const host = new TestClient(t.base, 'voice-host');
    await host.connect();
    await host.create('VOICE-HOST');

    const joiner = new TestClient(t.base, 'voice-joiner');
    await joiner.connect();
    await joiner.join(host.roomCode, 'VOICE-JOINER');

    const ack = await host.send({
      type: 'voiceSignal',
      token: host.token,
      targetId: joiner.playerId,
      signal: { kind: 'voice-ready', joinedAt: 123 },
    });
    assert.equal(ack.ok, true, JSON.stringify(ack.error));

    const relayed = await joiner.waitFor((m) => m.type === 'voiceSignal', 4000, 'voice signal');
    assert.equal(relayed.fromPlayerId, host.playerId);
    assert.equal(relayed.fromName, 'VOICE-HOST');
    assert.deepEqual(relayed.signal, { kind: 'voice-ready', joinedAt: 123 });

    const otherRoom = new TestClient(t.base, 'voice-other-room');
    await otherRoom.connect();
    await otherRoom.create('OTHER');
    await host.send({ type: 'voiceSignal', token: host.token, signal: { kind: 'voice-join' } });
    await otherRoom.poll(250);
    assert.equal(otherRoom.messages.some((m) => m.type === 'voiceSignal'), false, 'voice signal leaked to another room');
  } finally { await t.close(); }
});
