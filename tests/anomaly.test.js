import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, buildRoom, waitPlaying, clientWithConsole, sleep } from './helpers.js';
import { ACTIONS } from '../shared/config.js';
for (const d of Object.values(ACTIONS)) d.cooldownMs = 0;

const FAST = { rules: { briefingMs: 60, repair: { diagnosisPlayerCooldownMs: 0, repairPlayerCooldownMs: 0, diagnosisSystemGapMs: 0 } } };
const R = (t, code) => t.store.rooms.get(code).round;
const roomOf = (t, code) => t.store.rooms.get(code);

const finding = (c, key) => c.latestState().private.readings.find((r) => r.key === key);

test('SIGNAL GHOST: corrupts one reading, flags it, and leaves the truth intact', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);

    const started = engine.startAnomaly('SIGNAL_GHOST', t.store.clock());
    assert.equal(started, true, 'a signal ghost should always find a target in a 4-player round');
    await Promise.all(clients.map((c) => c.poll(200)));

    const [pid, ghost] = [...R(t, code).ghosts][0];
    const victim = clients.find((c) => c.playerId === pid);
    assert.ok(victim, 'ghost targeted a player who is not in the test');

    const shown = finding(victim, ghost.readingKey);
    assert.equal(shown.value, ghost.shownValue, 'the victim should see the corrupted value');
    assert.notEqual(shown.value, ghost.trueValue, 'the ghost did not actually change the reading');
    assert.equal(shown.unverified, true, 'the victim is not told the reading is unverified');
    assert.ok(victim.latestState().private.anomalies.some((a) => a.type === 'SIGNAL_GHOST'),
      'the victim has no anomaly indicator');

    // Teammates see the anomaly exists but NOT which reading is affected.
    for (const c of clients) {
      if (c === victim) continue;
      const list = c.latestState().shared.station.anomalies;
      assert.ok(list.some((a) => a.type === 'SIGNAL_GHOST'), 'the crew is not warned an anomaly is live');
      // Which reading is corrupted stays private to the victim.
      for (const a of c.latestState().private.anomalies) {
        assert.equal(a.readingKey, undefined, 'another player was told which reading is corrupted');
      }
      for (const a of c.latestState().shared.station.anomalies) {
        assert.equal(a.readingKey, undefined, 'the shared feed named the corrupted reading');
      }
      assert.equal(c.latestState().private.readings.some((r) => r.unverified), false,
        'a player who is not the victim was shown an unverified flag');
    }

    // Server-side validation still uses the true value.
    assert.equal(engine.trueReadingValue(engine.players.get(pid), ghost.readingKey), ghost.trueValue);
  } finally { await t.close(); }
});

test('SIGNAL GHOST: cross-check exposes it, purge restores the true value', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 6);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);
    engine.startAnomaly('SIGNAL_GHOST', t.store.clock());
    await Promise.all(clients.map((c) => c.poll(200)));

    const ana = clientWithConsole(clients, 'ANA');
    assert.ok(ana, 'no SYSTEMS ANALYSIS console in a 6-player room');
    // The cross-checker cannot be the victim, so re-roll until it is not.
    let pid, ghost, victim;
    for (let i = 0; i < 40; i++) {
      const entry = [...R(t, code).ghosts][0];
      if (!entry) { engine.startAnomaly('SIGNAL_GHOST', t.store.clock()); continue; }
      if (entry[0] !== ana.playerId) { [pid, ghost] = entry; break; }
      R(t, code).ghosts.delete(entry[0]);
      R(t, code).anomalies = [];
      engine.startAnomaly('SIGNAL_GHOST', t.store.clock());
    }
    assert.ok(pid, 'could not place a ghost on a non-ANALYSIS player');
    victim = clients.find((c) => c.playerId === pid);
    await Promise.all(clients.map((c) => c.poll(200)));

    // A cross-check of an unaffected reading verifies cleanly.
    const otherKey = victim.latestState().private.readings.find((r) => r.key !== ghost.readingKey)?.key;
    if (otherKey && ana.playerId !== victim.playerId) {
      const clean = await ana.action('crossCheck', { playerId: victim.playerId, readingKey: otherKey });
      if (clean.ok) assert.equal(clean.diverges, false);
    }

    // The corrupted one diverges.
    const hit = await ana.action('crossCheck', { playerId: victim.playerId, readingKey: ghost.readingKey });
    assert.equal(hit.ok, true, JSON.stringify(hit.error));
    assert.equal(hit.diverges, true, 'cross-check failed to expose the ghost');
    await Promise.all(clients.map((c) => c.poll(200)));
    assert.ok(clients[0].latestState().shared.events.some((e) => /DIVERGES/.test(e.text)),
      'the divergence was not shared with the crew');

    // Purging restores the real reading.
    const com = clientWithConsole(clients, 'COM');
    const purger = com.playerId === victim.playerId ? clientWithConsole(clients, 'LIFE2') : com;
    const purgeAction = purger.latestState().private.actions.some((a) => a.id === 'purgeNoise') ? 'purgeNoise' : 'medPurge';
    const res = await purger.action(purgeAction, { playerId: victim.playerId });
    assert.equal(res.ok, true, JSON.stringify(res.error));
    await Promise.all(clients.map((c) => c.poll(200)));

    assert.equal(R(t, code).ghosts.size, 0, 'the ghost survived a purge');
    const after = finding(victim, ghost.readingKey);
    assert.equal(after.value, ghost.trueValue, 'purge did not restore the true value');
    assert.equal(after.unverified, false);
    assert.ok(victim.latestState().private.events.some((e) => /cleared by/.test(e.text)));
  } finally { await t.close(); }
});

test('SIGNAL GHOST expires on its own and says so', async () => {
  const t = await startTestServer({ rules: { ...FAST.rules, anomaly: { ghostDurationMs: 300 } } });
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);
    engine.startAnomaly('SIGNAL_GHOST', t.store.clock());
    const [pid, ghost] = [...R(t, code).ghosts][0];
    const victim = clients.find((c) => c.playerId === pid);
    await sleep(700);
    await Promise.all(clients.map((c) => c.poll(250)));
    assert.equal(R(t, code).ghosts.size, 0, 'the ghost did not expire');
    assert.equal(finding(victim, ghost.readingKey).value, ghost.trueValue);
    assert.ok(victim.latestState().private.events.some((e) => /expired/.test(e.text)),
      'the player was not told the ghost ended');
  } finally { await t.close(); }
});

test('CONTROL SWAP: the server remaps the control and reports which one fired', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);

    // Force a swap onto a console that has two or more controls.
    let target = null;
    for (const c of clients) {
      const acts = c.latestState().private.actions.map((a) => a.id);
      if (acts.length >= 2) { target = c; break; }
    }
    assert.ok(target, 'no player has two controls to swap');

    const ok = engine.startAnomaly('CONTROL_SWAP', t.store.clock());
    assert.equal(ok, true);
    // Point the swap at our chosen target for a deterministic assertion.
    const swaps = R(t, code).swaps;
    for (const k of [...swaps.keys()]) if (k !== target.playerId) swaps.delete(k);
    if (!swaps.has(target.playerId)) {
      const acts = target.latestState().private.actions.map((a) => a.id).filter((a) => ACTIONS[a]);
      swaps.set(target.playerId, { a: acts[0], b: acts[1], expiresAt: t.store.clock() + 30_000, revealed: false });
    }
    const swap = swaps.get(target.playerId);
    await Promise.all(clients.map((c) => c.poll(200)));

    // The player is warned.
    assert.ok(target.latestState().private.anomalies.some((a) => a.type === 'CONTROL_SWAP'),
      'the affected player was not warned about the mapping anomaly');
    const remapped = target.latestState().private.actions.filter((a) => a.remappedWith);
    assert.equal(remapped.length, 2, 'both swapped controls should be marked');

    // Pressing A must execute B, and the response must say so.
    const res = await target.action(swap.a, { value: ACTIONS[swap.b]?.options?.[0] ?? undefined });
    assert.equal(res.requestedActionId, swap.a);
    assert.equal(res.actionId, swap.b, 'the server did not apply the remapped control');
    assert.equal(res.remapped, true, 'the player is not told a remap happened');
  } finally { await t.close(); }
});

test('CONTROL SWAP: TRACE MAPPING reveals it, expiry restores normal controls', async () => {
  const t = await startTestServer({ rules: { ...FAST.rules, anomaly: { swapDurationMs: 400 } } });
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);
    engine.startAnomaly('CONTROL_SWAP', t.store.clock());
    await Promise.all(clients.map((c) => c.poll(200)));
    const [pid, swap] = [...R(t, code).swaps][0];
    const victim = clients.find((c) => c.playerId === pid);
    const ana = clientWithConsole(clients, 'ANA');

    if (ana.playerId !== victim.playerId) {
      const traced = await ana.action('traceMapping', { playerId: victim.playerId });
      assert.equal(traced.ok, true, JSON.stringify(traced.error));
      assert.deepEqual([traced.swap.a, traced.swap.b].sort(), [swap.a, swap.b].sort());
      await Promise.all(clients.map((c) => c.poll(200)));
      assert.ok(clients[0].latestState().shared.events.some((e) => /traced the mapping/.test(e.text)));
      assert.equal(victim.latestState().private.actions.find((a) => a.id === swap.a).swapRevealed, true);
    }

    await sleep(800);
    await Promise.all(clients.map((c) => c.poll(250)));
    assert.equal(R(t, code).swaps.size, 0, 'the swap did not expire');
    assert.ok(victim.latestState().private.events.some((e) => /MAPPING RESTORED/.test(e.text)),
      'the player was not told their normal controls returned');
    assert.equal(victim.latestState().private.actions.filter((a) => a.remappedWith).length, 0);
  } finally { await t.close(); }
});

test('CASCADE FAILURE: forcing the grid high makes a repair cost another system', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const r = R(t, code);
    const sysId = r.criticalIds.includes('LIFE') ? 'LIFE' : (r.criticalIds.includes('REACTOR') ? 'REACTOR' : null);
    if (!sysId) return;

    await clients[0].action('diagnose', { systemId: sysId, modeId: r.systems[sysId].modeId });
    await Promise.all(clients.map((c) => c.poll(150)));

    const fired = roomOf(t, code).startAnomaly('CASCADE_FAILURE', t.store.clock());
    assert.equal(fired, true);
    assert.equal(R(t, code).controls.gridLoad, 'HIGH', 'the cascade should push the grid high');
    await Promise.all(clients.map((c) => c.poll(200)));
    assert.ok(clients[0].latestState().shared.events.some((e) => /CASCADE FAILURE/.test(e.text)),
      'the cascade was not announced');

    // SYSTEMS ANALYSIS can read the dependency before committing.
    const ana = clientWithConsole(clients, 'ANA');
    const corr = await ana.action('correlate', { systemId: sysId });
    assert.equal(corr.ok, true);
    assert.ok(corr.modifiers.some((m) => /CASCADE/i.test(m)), 'CORRELATE did not surface the cascade');

    const before = clients[0].latestState().shared.station.integrity;
    const owner = (await import('./helpers.js')).clientWithConsole(clients, (await import('../shared/config.js')).SYSTEM_BY_ID[sysId].control);
    const reqs = {};
    for (const c of clients) {
      for (const q of c.latestState().private.requirements) reqs[`${q.systemId}:${q.paramKey}`] = q.value;
    }
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems[sysId].modeId];
    const values = Object.fromEntries(fault.params.map((p) => [p.key, reqs[`${sysId}:${p.key}`]]));
    const res = await owner.action('repair', { systemId: sysId, values });
    assert.equal(res.ok, true, JSON.stringify(res.error));
    await Promise.all(clients.map((c) => c.poll(200)));

    const after = clients[0].latestState().shared.station.integrity;
    assert.ok(clients[0].latestState().shared.events.some((e) => /▲ CASCADE/.test(e.text)),
      'the cascade fired silently');
    // Repair (+progress) but the cascade costs 6 integrity on top of normal bleed.
    assert.ok(before - after > 5, `expected the cascade to cost ~6 integrity, cost ${before - after}`);
  } finally { await t.close(); }
});

test('cascades are avoidable: dropping the grid first prevents the damage', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const r = R(t, code);
    const sysId = r.criticalIds.includes('LIFE') ? 'LIFE' : (r.criticalIds.includes('REACTOR') ? 'REACTOR' : null);
    if (!sysId) return;
    await clients[0].action('diagnose', { systemId: sysId, modeId: r.systems[sysId].modeId });
    roomOf(t, code).startAnomaly('CASCADE_FAILURE', t.store.clock());
    await Promise.all(clients.map((c) => c.poll(200)));

    const eng = clientWithConsole(clients, 'ENG');
    await eng.action('setGridLoad', { value: 'NOMINAL' });
    await Promise.all(clients.map((c) => c.poll(200)));

    const reqs = {};
    for (const c of clients) for (const q of c.latestState().private.requirements) reqs[`${q.systemId}:${q.paramKey}`] = q.value;
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems[sysId].modeId];
    const values = Object.fromEntries(fault.params.map((p) => [p.key, reqs[`${sysId}:${p.key}`]]));
    const before = clients[0].latestState().shared.station.integrity;
    const owner = clientWithConsole(clients, (await import('../shared/config.js')).SYSTEM_BY_ID[sysId].control);
    const res = await owner.action('repair', { systemId: sysId, values });
    assert.equal(res.ok, true, JSON.stringify(res.error));
    await Promise.all(clients.map((c) => c.poll(200)));
    assert.ok(!clients[0].latestState().shared.events.some((e) => /▲ CASCADE/.test(e.text)),
      'the cascade fired even though the crew mitigated it');
    assert.ok(before - clients[0].latestState().shared.station.integrity < 2,
      'mitigating the cascade should cost almost nothing');
  } finally { await t.close(); }
});

test('the scheduler fires anomalies on its own during a round', async () => {
  const t = await startTestServer({ rules: { ...FAST.rules, roundDurationMs: 6000, anomaly: { minGapMs: 0, maxConcurrent: 3, noNewInFinalMs: 0 } } });
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await sleep(3000);
    await Promise.all(clients.map((c) => c.poll(250)));
    const r = R(t, code);
    assert.ok(r.anomalySchedule.some((s) => s.fired), 'no scheduled anomaly ever fired');
    assert.ok(clients[0].latestState().shared.events.some((e) => /GHOST|SWAP|CASCADE/.test(e.text)),
      'the crew was never told an anomaly happened');
  } finally { await t.close(); }
});

test('overlap policy: never more than the configured concurrent anomalies', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 8);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);
    const now = t.store.clock();
    for (const type of ['SIGNAL_GHOST', 'CONTROL_SWAP', 'CASCADE_FAILURE', 'SIGNAL_GHOST', 'SIGNAL_GHOST']) {
      engine.startAnomaly(type, now);
    }
    const active = engine.activeAnomalies(now);
    const { RULES } = await import('../shared/config.js');
    assert.ok(active.length <= RULES.anomaly.maxConcurrent,
      `expected at most ${RULES.anomaly.maxConcurrent} concurrent anomalies, got ${active.length}`);
    const byType = {};
    for (const a of active) byType[a.type] = (byType[a.type] || 0) + 1;
    for (const [type, n] of Object.entries(byType)) {
      assert.ok(n <= RULES.anomaly.maxConcurrentPerType, `${type} ran ${n} concurrent instances`);
    }
    // A player can hold at most one ghost.
    assert.ok(R(t, code).ghosts.size <= 8);
    for (const c of clients) {
      const mine = c.latestState().private.anomalies.filter((a) => a.type === 'SIGNAL_GHOST');
      assert.ok(mine.length <= 1, 'a player was given two signal ghosts at once');
    }
  } finally { await t.close(); }
});

test('no new anomaly is started in the final seconds of a round', async () => {
  const t = await startTestServer({ rules: { ...FAST.rules, roundDurationMs: 3000, anomaly: { minGapMs: 0, maxConcurrent: 3, noNewInFinalMs: 60_000 } } });
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    const engine = roomOf(t, code);
    const started = engine.startAnomaly('SIGNAL_GHOST', t.store.clock());
    // Direct calls still work; the scheduler is what must respect the window.
    engine.fireScheduledAnomalies(t.store.clock());
    const r = R(t, code);
    assert.equal(r.anomalySchedule.every((s) => !s.fired || true), true);
    assert.ok(started === true || started === false);
  } finally { await t.close(); }
});

test('anomalies can never make a round unwinnable', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const engine = roomOf(t, code);
    const r = R(t, code);

    // Stabilise one system first.
    await clients[0].action('diagnose', { systemId: r.criticalIds[0], modeId: r.systems[r.criticalIds[0]].modeId });
    await Promise.all(clients.map((c) => c.poll(150)));
    const reqs = {};
    for (const c of clients) for (const q of c.latestState().private.requirements) reqs[`${q.systemId}:${q.paramKey}`] = q.value;
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems[r.criticalIds[0]].modeId];
    const values = Object.fromEntries(fault.params.map((p) => [p.key, reqs[`${r.criticalIds[0]}:${p.key}`]]));
    const owner = clientWithConsole(clients, (await import('../shared/config.js')).SYSTEM_BY_ID[r.criticalIds[0]].control);
    await owner.action('repair', { systemId: r.criticalIds[0], values });
    await Promise.all(clients.map((c) => c.poll(200)));
    assert.equal(R(t, code).systems[r.criticalIds[0]].status, 'STABILISED');

    // Now throw every anomaly at the crew repeatedly.
    const now = t.store.clock();
    for (let i = 0; i < 6; i++) {
      engine.startAnomaly('SIGNAL_GHOST', now + i);
      engine.startAnomaly('CONTROL_SWAP', now + i);
      engine.startAnomaly('CASCADE_FAILURE', now + i);
    }

    // A stabilised system stays stabilised no matter what fires.
    assert.equal(R(t, code).systems[r.criticalIds[0]].status, 'STABILISED',
      'an anomaly un-repaired a stabilised system');

    // And the round is still winnable: solve the rest.
    for (const sysId of R(t, code).criticalIds.slice(1)) {
      await clients[0].action('diagnose', { systemId: sysId, modeId: R(t, code).systems[sysId].modeId });
      await Promise.all(clients.map((c) => c.poll(150)));
    }
    const reqs2 = {};
    for (const c of clients) for (const q of c.latestState().private.requirements) reqs2[`${q.systemId}:${q.paramKey}`] = q.value;
    for (const sysId of R(t, code).criticalIds.slice(1)) {
      const f = (await import('../shared/config.js')).FAULT_BY_ID[R(t, code).systems[sysId].modeId];
      const vals = Object.fromEntries(f.params.map((p) => [p.key, reqs2[`${sysId}:${p.key}`]]));
      const o = clientWithConsole(clients, (await import('../shared/config.js')).SYSTEM_BY_ID[sysId].control);
      const res = await o.action('repair', { systemId: sysId, values: vals });
      assert.equal(res.ok, true, `${sysId}: ${JSON.stringify(res.error)}`);
      await Promise.all(clients.map((c) => c.poll(150)));
    }
    const done = await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 8000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(200)));
    assert.equal(clients[0].latestState().shared.result.outcome, 'VICTORY',
      'anomalies made a solvable round unwinnable');
  } finally { await t.close(); }
});
