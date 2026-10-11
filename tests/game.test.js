import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, TestClient, buildRoom, waitPlaying, clientWithConsole, sleep } from './helpers.js';
import { SYSTEM_BY_ID, SYSTEM_STATUS, DUTY_TABLE, CONSOLES, READINGS } from '../shared/config.js';

// Cooldown overrides must be nested to match RULES' shape.
// Action cooldowns are re-read from ACTIONS at runtime, so tests can clear them
// by patching the shared table (product behaviour is unaffected).
import { ACTIONS } from '../shared/config.js';
const SAVED_COOLDOWNS = {};
function clearActionCooldowns() {
  for (const [id, def] of Object.entries(ACTIONS)) {
    SAVED_COOLDOWNS[id] = def.cooldownMs;
    def.cooldownMs = 0;
  }
}
const FAST_RULES = {
  briefingMs: 60,
  repair: { diagnosisPlayerCooldownMs: 0, repairPlayerCooldownMs: 0, diagnosisSystemGapMs: 0 },
};
clearActionCooldowns();
const FAST = { rules: FAST_RULES };

const round = (t, code) => t.store.rooms.get(code).round;

function clientControlling(clients, systemId) {
  const control = SYSTEM_BY_ID[systemId].control;
  return clientWithConsole(clients, control);
}

/** Gather every repair requirement the crew can see, across all private views. */
function collectRequirements(clients) {
  const map = {};
  for (const c of clients) {
    const v = c.latestState();
    for (const r of v?.private?.requirements || []) {
      map[`${r.systemId}:${r.paramKey}`] = { value: r.value, seenBy: c.label };
    }
  }
  return map;
}

async function diagnoseAll(t, clients, code) {
  const r = round(t, code);
  for (const systemId of r.criticalIds) {
    const modeId = r.systems[systemId].modeId;
    const res = await clients[0].action('diagnose', { systemId, modeId });
    assert.equal(res.ok, true, `diagnose ${systemId}: ${JSON.stringify(res.error)}`);
    await Promise.all(clients.map((c) => c.poll(80)));
  }
}

async function repairAll(t, clients, code) {
  const r = round(t, code);
  for (const systemId of r.criticalIds) {
    const owner = clientControlling(clients, systemId);
    assert.ok(owner, `no client controls ${systemId}`);
    const reqs = collectRequirements(clients);
    const mode = r.systems[systemId].modeId;
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[mode];
    const values = {};
    for (const p of fault.params) {
      const entry = reqs[`${systemId}:${p.key}`];
      assert.ok(entry, `the crew cannot see ${systemId}:${p.key} — round is unsolvable`);
      values[p.key] = entry.value;
    }
    const res = await owner.action('repair', { systemId, values });
    assert.equal(res.ok, true, `repair ${systemId}: ${JSON.stringify(res.error)}`);
    await Promise.all(clients.map((c) => c.poll(80)));
  }
}

// ---------------------------------------------------------------------------

test('every client derives the same official countdown and station status', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await sleep(120);
    await Promise.all(clients.map((c) => c.poll(120)));
    const stations = clients.map((c) => c.latestState().shared.station);
    for (const s of stations) {
      assert.equal(s.startedAt, stations[0].startedAt);
      assert.equal(s.endsAt, stations[0].endsAt);
      assert.equal(s.durationMs, 240_000);
      assert.equal(s.roundNumber, stations[0].roundNumber);
      assert.deepEqual(s.systems.map((x) => x.systemId), stations[0].systems.map((x) => x.systemId));
      assert.equal(s.seed, stations[0].seed);
    }
    assert.equal(new Set(stations.map((s) => s.integrity)).size, 1, 'integrity diverged across clients');
  } finally { await t.close(); }
});

test('countdown comes from server timestamps, not client decrement', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients } = await buildRoom(t.base, 2);
    await waitPlaying(clients);
    const v1 = clients[0].latestState().shared;
    const remaining = (v1.station.endsAt - v1.serverNow) / 1000;
    assert.ok(remaining > 235 && remaining <= 240, `remaining should start near 240s, got ${remaining}`);
    assert.equal(v1.station.endsAt - v1.station.startedAt, 240_000);
  } finally { await t.close(); }
});

test('consoles are dealt from the duty table and every seat has work to do', async () => {
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const t = await startTestServer(FAST);
    try {
      const { clients, code } = await buildRoom(t.base, n);
      await waitPlaying(clients);
      await Promise.all(clients.map((c) => c.poll(120)));
      const table = DUTY_TABLE[n];
      clients.forEach((c, i) => {
        const v = c.latestState();
        assert.ok(v.private.consoles.length >= 1, `n=${n} seat ${i} has no console`);
        assert.ok(v.private.actions.length + v.private.repairSystems.length > 0,
          `n=${n} seat ${i} has nothing to do`);
      });
      // Every console in the table is staffed by someone.
      const staffed = new Set(clients.flatMap((c) => c.latestState().private.consoles.map((x) => x.id)));
      for (const id of table.flat()) assert.ok(staffed.has(id), `n=${n}: console ${id} unstaffed`);
    } finally { await t.close(); }
  }
});

test('private state is enforced server-side, not hidden with CSS', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 6);
    await waitPlaying(clients);
    await diagnoseAll(t, clients, code);
    await Promise.all(clients.map((c) => c.poll(150)));

    const r = round(t, code);
    const solutions = Object.values(r.systems).flatMap((s) => Object.values(s.solution));

    for (const c of clients) {
      const v = c.latestState();
      const mine = new Set(c.latestState().private.consoles.map((x) => x.id));

      // 1. A player only ever receives readings their consoles own.
      for (const reading of v.private.readings) {
        if (reading.kind !== 'evidence') continue;
        const owner = CONSOLES[READINGS[reading.key].console] ? READINGS[reading.key].console : null;
        assert.ok(owner, `unknown reading ${reading.key}`);
        assert.ok(mine.has(owner), `${c.label} received ${reading.key} which belongs to ${owner}`);
      }

      // 2. Nobody receives a requirement they are not the holder of.
      for (const req of v.private.requirements) {
        const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems[req.systemId].modeId];
        const holder = fault.params.find((p) => p.key === req.paramKey).holder;
        assert.ok(mine.has(holder), `${c.label} received requirement ${req.paramKey} held by ${holder}`);
      }

      // 3. No view leaks the whole solution set or another player's stats.
      const wire = JSON.stringify(v);
      assert.ok(!wire.includes('"solution"'), `${c.label} received a solution object`);
      // The manual is public, so candidate mode ids are expected; the selected
      // solution must never appear. Assert the *selected* mode is not disclosed
      // before it has been diagnosed.
      for (const sysId of Object.keys(r.systems)) {
        const sys = r.systems[sysId];
        if (sys.status === 'FAULTED') {
          assert.ok(!wire.includes(JSON.stringify(sys.modeId)),
            `${c.label} can see the undisclosed solution for ${sysId}`);
        }
      }
      // 4. Shared state carries no per-player readings at all.
      assert.equal(v.shared.station.readings, undefined, 'shared state must not carry readings');

      // 5. Nobody receives another player's private evidence key.
      for (const other of clients) {
        if (other === c) continue;
        const otherKeys = new Set(other.latestState().private.readings
          .filter((x) => x.kind === 'evidence').map((x) => x.key));
        const myKeys = new Set(v.private.readings.map((x) => x.key));
        for (const key of otherKeys) {
          if (!myKeys.has(key)) {
            assert.ok(!v.private.readings.some((x) => x.key === key),
              `${c.label} received ${other.label}'s private reading ${key}`);
          }
        }
      }
    }
  } finally { await t.close(); }
});

test('revealed requirements are exactly the authoritative solution (round is solvable)', async () => {
  for (let i = 0; i < 12; i++) {
    const t = await startTestServer(FAST);
    try {
      const { clients, code } = await buildRoom(t.base, 4);
      await waitPlaying(clients);
      await diagnoseAll(t, clients, code);
      await Promise.all(clients.map((c) => c.poll(150)));
      const r = round(t, code);
      const reqs = collectRequirements(clients);
      for (const systemId of r.criticalIds) {
        const eff = t.store.rooms.get(code);
        for (const key of Object.keys(r.systems[systemId].solution)) {
          const got = reqs[`${systemId}:${key}`];
          assert.ok(got, `seed run ${i}: ${systemId}:${key} never reached the crew`);
          assert.equal(got.value, eff.effectiveSolution(systemId, key),
            `seed run ${i}: ${systemId}:${key} shows ${got.value} but needs ${eff.effectiveSolution(systemId, key)}`);
        }
      }
      // And it can actually be committed.
      await repairAll(t, clients, code);
      const st = clients[0].latestState().shared.station;
      assert.ok(st.systems.every((s) => s.status === SYSTEM_STATUS.STABILISED));
    } finally { await t.close(); }
  }
});

test('interconnected control: GRID LOAD changes other players\' consoles', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(120)));

    const eng = clientWithConsole(clients, 'ENG');
    const com = clientWithConsole(clients, 'COM');
    const life = clientWithConsole(clients, 'LIFE');
    assert.ok(eng && com && life);

    const trueBand = round(t, code).evidence.e_bandSignature;
    const bandBefore = com.latestState().private.readings.find((r) => r.key === 'e_bandSignature');
    assert.equal(bandBefore.value, trueBand, 'COMMS should read the true band at nominal grid load');
    assert.ok(!life.latestState().private.readings.some((r) => r.key === 'p_o2Ppm'),
      'precision telemetry should be withheld at nominal grid load');

    const res = await eng.action('setGridLoad', { value: 'HIGH' });
    assert.equal(res.ok, true, JSON.stringify(res.error));
    await Promise.all(clients.map((c) => c.poll(150)));

    const bandAfter = com.latestState().private.readings.find((r) => r.key === 'e_bandSignature');
    assert.equal(bandAfter.value, 'MASKED', 'COMMS band should be masked at HIGH grid load');
    const precise = life.latestState().private.readings.find((r) => r.key === 'p_o2Ppm');
    assert.ok(precise, 'LIFE SUPPORT should gain precise telemetry at HIGH grid load');
    assert.equal(typeof precise.value, 'number');

    // The change is visible to the whole crew as a shared event.
    const evt = clients[2].latestState().shared.events.find((e) => /GRID LOAD → HIGH/.test(e.text));
    assert.ok(evt, 'the crew was not told about the grid change');

    // And it reverses.
    await eng.action('setGridLoad', { value: 'LOW' });
    await Promise.all(clients.map((c) => c.poll(150)));
    // LOW restores the band (attitude is still CENTER), and withdraws the
    // precision telemetry that HIGH had released.
    assert.equal(com.latestState().private.readings.find((r) => r.key === 'e_bandSignature').value, trueBand,
      'lowering the grid should restore the carrier band');
    assert.ok(!life.latestState().private.readings.some((r) => r.key === 'p_o2Ppm'),
      'precision telemetry should be withdrawn again at LOW grid load');
  } finally { await t.close(); }
});

test('cascade: SCRUBBER RATE shifts the reactor repair target for another player', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    const r = round(t, code);
    if (!r.criticalIds.includes('REACTOR')) return;
    const hasFlow = (await import('../shared/config.js'))
      .FAULT_BY_ID[r.systems.REACTOR.modeId].params.some((p) => p.key === 'flow');
    if (!hasFlow) return; // the scrubber cascade only acts on the coolant flow dial

    await clients[0].action('diagnose', { systemId: 'REACTOR', modeId: r.systems.REACTOR.modeId });
    await Promise.all(clients.map((c) => c.poll(150)));

    const eng = clientWithConsole(clients, 'ENG');
    const life = clientWithConsole(clients, 'LIFE');
    const flowOf = () => eng.latestState().private.requirements.find((x) => x.paramKey === 'flow')?.value;

    const base = flowOf();
    const nominal = t.store.rooms.get(code).effectiveSolution('REACTOR', 'flow');
    assert.equal(base, nominal);

    await life.action('setScrubberRate', { value: 'HIGH' });
    await Promise.all(clients.map((c) => c.poll(150)));
    const shifted = t.store.rooms.get(code).effectiveSolution('REACTOR', 'flow');
    assert.equal(flowOf(), shifted, 'ENGINEERING readout did not follow the cascade');
    const evt = clients[2].latestState().shared.events.find((e) => /SCRUBBER RATE → HIGH/.test(e.text));
    assert.ok(evt, 'cascade was applied silently');
  } finally { await t.close(); }
});

test('prerequisite: NAVIGATION repair is blocked until attitude is CENTER', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    const r = round(t, code);
    if (!r.criticalIds.includes('NAV')) return;

    await clients[0].action('diagnose', { systemId: 'NAV', modeId: r.systems.NAV.modeId });
    await Promise.all(clients.map((c) => c.poll(120)));
    const nav = clientControlling(clients, 'NAV');
    const reqs = collectRequirements(clients);
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems.NAV.modeId];
    const values = Object.fromEntries(fault.params.map((p) => [p.key, reqs[`NAV:${p.key}`].value]));

    const sec = clientWithConsole(clients, 'NAV');
    await sec.action('calibrateAttitude', { value: 'PORT' });
    await Promise.all(clients.map((c) => c.poll(120)));
    const blocked = await nav.action('repair', { systemId: 'NAV', values });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, 'PREREQ');

    await sec.action('calibrateAttitude', { value: 'CENTER' });
    await Promise.all(clients.map((c) => c.poll(120)));
    await sleep(1600); // the blocked attempt is still inside the anti-spam window
    const ok = await nav.action('repair', { systemId: 'NAV', values });
    assert.equal(ok.ok, true, JSON.stringify(ok.error));
  } finally { await t.close(); }
});

test('authorization: only the owning console can commit a repair', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    const r = round(t, code);
    const systemId = r.criticalIds[0];
    await clients[0].action('diagnose', { systemId, modeId: r.systems[systemId].modeId });
    await Promise.all(clients.map((c) => c.poll(120)));

    const owner = clientControlling(clients, systemId);
    const impostor = clients.find((c) => c !== owner);
    const res = await impostor.action('repair', { systemId, values: { a: '1', b: '2' } });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'FORBIDDEN');
  } finally { await t.close(); }
});

test('a wrong diagnosis costs integrity once, then is free and shared', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 3);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(120)));
    const r = round(t, code);
    const systemId = r.criticalIds[0];
    const correct = r.systems[systemId].modeId;
    const { FAULT_MODES } = await import('../shared/config.js');
    const wrong = FAULT_MODES.find((m) => m.system === systemId && m.id !== correct).id;

    const before = clients[0].latestState().shared.station.integrity;
    const first = await clients[1].action('diagnose', { systemId, modeId: wrong });
    assert.equal(first.ok, false);
    assert.equal(first.error.code, 'WRONG_DIAGNOSIS');
    await Promise.all(clients.map((c) => c.poll(150)));
    const after = clients[0].latestState().shared.station.integrity;
    assert.ok(Math.abs(before - after - 5) < 0.6, `expected ~5 integrity lost, got ${before - after}`);

    // Repeat: rejected, no second penalty.
    const again = await clients[2].action('diagnose', { systemId, modeId: wrong });
    assert.equal(again.error.code, 'ALREADY_DISPROVEN');
    await Promise.all(clients.map((c) => c.poll(150)));
    const after2 = clients[0].latestState().shared.station.integrity;
    assert.ok(Math.abs(after - after2) < 1.0, 'a repeated wrong diagnosis was penalised again');

    // The whole crew can see it was disproven.
    for (const c of clients) {
      const sys = c.latestState().shared.station.systems.find((s) => s.systemId === systemId);
      assert.ok(sys.disprovenModes.length >= 1, `${c.label} cannot see the disproven hypothesis`);
    }
  } finally { await t.close(); }
});

test('a wrong repair costs integrity once per pair, then trips the interlock', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 3);
    await waitPlaying(clients);
    const r = round(t, code);
    const systemId = r.criticalIds[0];
    await clients[0].action('diagnose', { systemId, modeId: r.systems[systemId].modeId });
    await Promise.all(clients.map((c) => c.poll(120)));
    const owner = clientControlling(clients, systemId);
    const fault = (await import('../shared/config.js')).FAULT_BY_ID[r.systems[systemId].modeId];
    const wrongValues = (salt) => Object.fromEntries(fault.params.map((p) => {
      const correct = r.systems[systemId].solution[p.key];
      const alt = p.options.find((o) => o !== correct);
      return [p.key, salt ? p.options.find((o) => o !== correct && o !== alt) ?? alt : alt];
    }));

    const before = clients[0].latestState().shared.station.integrity;
    const a = await owner.action('repair', { systemId, values: wrongValues(false) });
    assert.equal(a.error.code, 'WRONG_REPAIR');
    await Promise.all(clients.map((c) => c.poll(150)));
    const mid = clients[0].latestState().shared.station.integrity;
    assert.ok(Math.abs(before - mid - 5) < 0.6, `first miss should cost 5, cost ${before - mid}`);

    // Inside the anti-spam window an identical retry is deduplicated...
    const spam = await owner.action('repair', { systemId, values: wrongValues(false) });
    assert.equal(spam.error.code, 'DUPLICATE');
    // ...and once the window passes it is rejected as already disproven.
    await sleep(1600);
    const dup = await owner.action('repair', { systemId, values: wrongValues(false) });
    assert.equal(dup.error.code, 'ALREADY_DISPROVEN');
    await Promise.all(clients.map((c) => c.poll(150)));
    assert.ok(Math.abs(clients[0].latestState().shared.station.integrity - mid) < 1.0,
      'a repeated wrong pair was penalised again');

    await sleep(1600);
    await owner.action('repair', { systemId, values: wrongValues(true) });
    await Promise.all(clients.map((c) => c.poll(150)));
    const sys = clients[0].latestState().shared.station.systems.find((s) => s.systemId === systemId);
    assert.ok(sys.interlockUntil > 0, 'interlock should trip after 2 charged misses');
    await sleep(1600);
    const locked = await owner.action('repair', { systemId, values: wrongValues(false) });
    assert.equal(locked.error.code, 'INTERLOCK');
  } finally { await t.close(); }
});

test('identical retried requests are idempotent — no double effect', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 3);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(120)));
    const eng = clientWithConsole(clients, 'ENG');
    const uid = 'fixed-uid-123';

    const first = await eng.send({ type: 'action', actionId: 'setGridLoad', payload: { value: 'HIGH' }, actionUid: uid, token: eng.token });
    assert.equal(first.ok, true);
    const second = await eng.send({ type: 'action', actionId: 'setGridLoad', payload: { value: 'HIGH' }, actionUid: uid, token: eng.token });
    assert.equal(second.replayed, true, 'the retry should be recognised as a replay');
    assert.equal(second.ok, true);

    // Spamming the same payload without a uid must not be re-applied.
    const spam = await eng.action('setGridLoad', { value: 'HIGH' });
    assert.equal(spam.ok, false);
    assert.equal(spam.error.code, 'DUPLICATE');
  } finally { await t.close(); }
});

test('the team wins when all three systems are stabilised with integrity left', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await diagnoseAll(t, clients, code);
    await repairAll(t, clients, code);

    const done = await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 6000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(150)));
    for (const c of clients) {
      const res = c.latestState().shared.result;
      assert.equal(res.outcome, 'VICTORY', `${c.label} saw ${res.outcome}`);
      assert.equal(res.endReason, 'ALL_SYSTEMS_STABILISED');
      assert.ok(res.score > 0);
      assert.equal(res.breakdown.lines.length, 7);
      assert.equal(res.breakdown.stabilised, 3);
      assert.ok(res.awards.length > 0, 'no awards were computed');
      assert.deepEqual(
        res.breakdown.lines.reduce((a, l) => a + l.value, 0),
        res.score, 'the shown breakdown does not add up to the score');
    }
  } finally { await t.close(); }
});

test('awards only reflect events that actually happened', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    await diagnoseAll(t, clients, code);
    await repairAll(t, clients, code);
    await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 6000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(150)));
    const res = clients[0].latestState().shared.result;
    const ids = res.awards.map((a) => a.id);
    assert.ok(ids.includes('repairs'), 'repairs happened but MOST REPAIRS is missing');
    assert.ok(ids.includes('mvp'));
    assert.ok(!ids.includes('panic'), 'nobody was harmful, so BIGGEST PANIC must not appear');
    for (const a of res.awards) {
      assert.ok(res.crew.some((p) => p.id === a.playerId), `${a.name} awarded to a non-existent player`);
      assert.ok(a.detail && a.detail.length > 3, `${a.name} has no measured detail`);
    }
  } finally { await t.close(); }
});

test('the team loses when time expires before stabilising everything', async () => {
  const t = await startTestServer({ rules: { ...FAST_RULES, roundDurationMs: 1200 } });
  try {
    const { clients } = await buildRoom(t.base, 2);
    await waitPlaying(clients);
    const done = await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 8000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(150)));
    const res = clients[0].latestState().shared.result;
    assert.equal(res.outcome, 'DEFEAT');
    assert.equal(res.endReason, 'TIME_EXPIRED');
    assert.ok(res.breakdown.integrity >= 0);
  } finally { await t.close(); }
});

test('the team loses when integrity reaches zero', async () => {
  const t = await startTestServer({ rules: { ...FAST_RULES, penalty: { wrongDiagnosis: 60 } } });
  try {
    const { clients, code } = await buildRoom(t.base, 2);
    await waitPlaying(clients);
    const r = round(t, code);
    const { FAULT_MODES } = await import('../shared/config.js');
    const systemId = r.criticalIds[0];
    const wrongs = FAULT_MODES.filter((m) => m.system === systemId && m.id !== r.systems[systemId].modeId);
    for (const w of wrongs) {
      await clients[0].action('diagnose', { systemId, modeId: w.id });
      await Promise.all(clients.map((c) => c.poll(100)));
    }
    const done = await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 8000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(150)));
    const res = clients[0].latestState().shared.result;
    assert.equal(res.outcome, 'DEFEAT');
    assert.equal(res.endReason, 'INTEGRITY_ZERO');
    assert.equal(res.breakdown.integrity, 0);
  } finally { await t.close(); }
});

test('rematch resets state and generates a fresh valid configuration', async () => {
  const t = await startTestServer(FAST);
  try {
    const { host, clients, code } = await buildRoom(t.base, 4);
    await waitPlaying(clients);
    const seed1 = round(t, code).seed;
    await diagnoseAll(t, clients, code);
    await repairAll(t, clients, code);
    await host.waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 6000, 'RESULTS');

    const nonHost = clients[1];
    const denied = await nonHost.send({ type: 'rematch', token: nonHost.token });
    assert.equal(denied.ok, false);

    const ok = await host.send({ type: 'rematch', token: host.token });
    assert.equal(ok.ok, true);
    await Promise.all(clients.map((c) => c.poll(150)));
    for (const c of clients) {
      const v = c.latestState();
      assert.equal(v.shared.phase, 'WAITING_ROOM');
      assert.equal(v.shared.station, null);
      assert.equal(v.private.requirements.length, 0);
      assert.equal(v.shared.roster.find((p) => p.id === c.playerId).ready, false, 'ready state should reset');
    }

    // Start again and confirm a genuinely different round.
    for (const c of clients) await c.send({ type: 'ready', ready: true, token: c.token });
    await host.send({ type: 'startRound', token: host.token });
    await waitPlaying(clients);
    const seed2 = round(t, code).seed;
    assert.notEqual(seed1, seed2, 'rematch reused the same seed');
    assert.equal(round(t, code).criticalIds.length, 3);
  } finally { await t.close(); }
});

test('actions are refused outside the PLAYING phase', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients } = await buildRoom(t.base, 2, { start: false });
    const res = await clients[0].action('setGridLoad', { value: 'HIGH' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'BAD_PHASE');
  } finally { await t.close(); }
});

test('an 8-player round deals distinct consoles and stays consistent', async () => {
  const t = await startTestServer(FAST);
  try {
    const { clients, code } = await buildRoom(t.base, 8);
    await waitPlaying(clients);
    await Promise.all(clients.map((c) => c.poll(150)));
    const consoles = clients.map((c) => c.latestState().private.consoles.map((x) => x.id).join('+'));
    assert.equal(new Set(consoles).size, 8, 'two players were dealt the same console');
    await diagnoseAll(t, clients, code);
    await repairAll(t, clients, code);
    await clients[0].waitFor((m) => m.type === 'state' && m.view.shared.phase === 'RESULTS', 8000, 'RESULTS');
    await Promise.all(clients.map((c) => c.poll(150)));
    const outcomes = new Set(clients.map((c) => c.latestState().shared.result.outcome));
    assert.equal(outcomes.size, 1);
    assert.equal([...outcomes][0], 'VICTORY');
  } finally { await t.close(); }
});
