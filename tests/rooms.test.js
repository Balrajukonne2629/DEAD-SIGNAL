import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, TestClient, buildRoom, waitPlaying, sleep } from './helpers.js';
import { isValidCode } from '../shared/ids.js';
import { RULES } from '../shared/config.js';

test('health endpoint reports a live server', async () => {
  const t = await startTestServer();
  try {
    const h = await (await fetch(`${t.base}/api/health`)).json();
    assert.equal(h.ok, true);
    assert.ok(h.version);
  } finally { await t.close(); }
});

test('CREATE ROOM returns a valid, human-readable, unambiguous code', async () => {
  const t = await startTestServer();
  try {
    const c = new TestClient(t.base);
    await c.connect();
    const r = await c.create('RIPLEY');
    assert.equal(r.ok, true);
    assert.equal(r.roomCode.length, RULES.roomCodeLength);
    assert.ok(isValidCode(r.roomCode));
    for (const ch of r.roomCode) {
      assert.ok(!'ILO01'.includes(ch), `ambiguous character ${ch} in code`);
    }
    assert.ok(r.token && r.playerId);
  } finally { await t.close(); }
});

test('room codes are case-insensitive and tolerate separators', async () => {
  const t = await startTestServer();
  try {
    const host = new TestClient(t.base);
    await host.connect();
    const r = await host.create('HOST');
    const code = r.roomCode;

    for (const variant of [code.toLowerCase(), code.split('').join('-'), `  ${code.toLowerCase()} `]) {
      const c = new TestClient(t.base);
      await c.connect();
      const reply = await c.send({ type: 'joinRoom', code: variant, name: `JOINER-${variant.length}` });
      assert.equal(reply.ok, true, `variant "${variant}" should join`);
      assert.equal(reply.roomCode, code);
    }
  } finally { await t.close(); }
});

test('invalid room codes are rejected with a helpful message', async () => {
  const t = await startTestServer();
  try {
    for (const bad of ['', 'ABC', 'TOOLONGCODE', '!!!!', 'ABC1I']) {
      const c = new TestClient(t.base);
      await c.connect();
      const r = await c.send({ type: 'joinRoom', code: bad, name: 'X' });
      assert.equal(r.ok, false, `"${bad}" should be rejected`);
      assert.equal(r.error.code, 'INVALID_CODE');
      assert.ok(r.error.message.length > 10);
    }
  } finally { await t.close(); }
});

test('a well-formed but nonexistent code is rejected as NO_ROOM', async () => {
  const t = await startTestServer();
  try {
    const c = new TestClient(t.base);
    await c.connect();
    const r = await c.send({ type: 'joinRoom', code: 'ZZZZZ', name: 'X' });
    assert.equal(r.error.code, 'NO_ROOM');
  } finally { await t.close(); }
});

test('the server enforces the 8-player limit', async () => {
  const t = await startTestServer();
  try {
    const { clients } = await buildRoom(t.base, 8, { start: false });
    assert.equal(clients.length, 8);
    const ninth = new TestClient(t.base);
    await ninth.connect();
    const r = await ninth.send({ type: 'joinRoom', code: clients[0].roomCode, name: 'NINTH' });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'ROOM_FULL');
    // The room is still exactly 8.
    const view = await clients[0].state();
    assert.equal(view.shared.playerCount, 8);
  } finally { await t.close(); }
});

test('lobby roster and ready state update in realtime across devices', async () => {
  const t = await startTestServer();
  try {
    const host = new TestClient(t.base);
    await host.connect();
    await host.create('HOST');

    const p2 = new TestClient(t.base);
    await p2.connect();
    await p2.join(host.roomCode, 'SECOND');

    // The host must see the new player without polling its own action.
    const hostView = await host.waitFor((m) => m.type === 'state'
      && m.view.shared.roster.some((p) => p.name === 'SECOND'), 4000, 'roster update');
    assert.equal(hostView.view.shared.roster.length, 2);
    assert.equal(hostView.view.shared.hostName, 'HOST');
    assert.ok(hostView.view.shared.roster.find((p) => p.name === 'HOST').isHost);

    await p2.send({ type: 'ready', ready: true, token: p2.token });
    const seen = await host.waitFor((m) => m.type === 'state'
      && m.view.shared.roster.find((p) => p.name === 'SECOND')?.ready === true, 4000, 'ready flag');
    assert.ok(seen, 'host never saw SECOND become ready');
  } finally { await t.close(); }
});

test('only the host can start a round', async () => {
  const t = await startTestServer();
  try {
    const { host, clients } = await buildRoom(t.base, 3, { start: false });
    const r = await clients[1].send({ type: 'startRound', token: clients[1].token });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'NOT_HOST');
    const ok = await host.send({ type: 'startRound', token: host.token });
    assert.equal(ok.ok, true);
  } finally { await t.close(); }
});

test('a round needs at least two connected, ready players', async () => {
  const t = await startTestServer();
  try {
    const host = new TestClient(t.base);
    await host.connect();
    await host.create('HOST');
    let r = await host.send({ type: 'startRound', token: host.token });
    assert.equal(r.error.code, 'NOT_ENOUGH_PLAYERS');

    const p2 = new TestClient(t.base);
    await p2.connect();
    await p2.join(host.roomCode, 'SECOND');
    r = await host.send({ type: 'startRound', token: host.token });
    assert.equal(r.error.code, 'NOT_ENOUGH_READY');

    await host.send({ type: 'ready', ready: true, token: host.token });
    await p2.send({ type: 'ready', ready: true, token: p2.token });
    r = await host.send({ type: 'startRound', token: host.token });
    assert.equal(r.ok, true);
  } finally { await t.close(); }
});

test('joining an already-started room is refused', async () => {
  const t = await startTestServer({ rules: { briefingMs: 60_000 } });
  try {
    const { host } = await buildRoom(t.base, 2);
    await host.waitFor((m) => m.type === 'state', 3000, 'state');
    const late = new TestClient(t.base);
    await late.connect();
    const r = await late.send({ type: 'joinRoom', code: host.roomCode, name: 'LATE' });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'IN_PROGRESS');
  } finally { await t.close(); }
});

test('a disconnected player reconnects to the same seat, no duplicate', async () => {
  const t = await startTestServer();
  try {
    const { host, clients } = await buildRoom(t.base, 3, { start: false });
    const before = (await host.state()).shared.roster.map((p) => p.id).sort();
    const leaver = clients[2];
    const savedToken = leaver.token;
    const savedId = leaver.playerId;

    // Simulate a dropped device: brand new connection, same reconnect token.
    const back = new TestClient(t.base);
    await back.connect();
    const r = await back.send({ type: 'joinRoom', code: host.roomCode, name: 'IGNORED', reconnectToken: savedToken });
    assert.equal(r.ok, true);
    assert.equal(r.reconnected, true, 'should be recognised as a reconnect');
    assert.equal(r.playerId, savedId, 'reconnect must restore the original player id');

    const after = (await host.state()).shared.roster.map((p) => p.id).sort();
    assert.deepEqual(after, before, 'reconnect created or destroyed a seat');
    assert.equal(after.length, 3);
  } finally { await t.close(); }
});

test('host transfer is deterministic when the host leaves', async () => {
  const t = await startTestServer();
  try {
    const { host, clients } = await buildRoom(t.base, 4, { start: false });
    const order = (await clients[1].state()).shared.roster.slice().sort((a, b) => a.seat - b.seat);
    const expected = order.find((p) => p.seat === 1).id;

    await host.send({ type: 'leave', token: host.token });
    const view = await clients[1].waitFor(
      (m) => m.type === 'state' && m.view.shared.hostId !== host.playerId, 4000, 'host transfer');
    assert.equal(view.view.shared.hostId, expected, 'host should pass to the earliest-joined remaining player');
    assert.equal(view.view.shared.playerCount, 3);
  } finally { await t.close(); }
});

test('a bad token cannot drive another player\'s seat', async () => {
  const t = await startTestServer();
  try {
    const { host, clients } = await buildRoom(t.base, 3, { start: false });
    const r = await clients[1].send({ type: 'ready', ready: true, token: 'not-a-real-token' });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'FORBIDDEN');
  } finally { await t.close(); }
});

test('leaving an empty room closes it and frees the code', async () => {
  const t = await startTestServer();
  try {
    const c = new TestClient(t.base);
    await c.connect();
    const r = await c.create('SOLO');
    await c.send({ type: 'leave', token: c.token });
    assert.equal(t.store.rooms.has(r.roomCode), false);
  } finally { await t.close(); }
});
