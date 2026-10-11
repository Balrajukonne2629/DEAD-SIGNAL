import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRoundPlan, assignDuties, consoleReadings, consoleActions } from '../shared/plan.js';
import { CONSOLES, FAULT_MODES, READINGS, RULES } from '../shared/config.js';

test('round plan: 3 distinct critical systems, always', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const plan = generateRoundPlan(seed);
    assert.equal(plan.systemIds.length, 3);
    assert.equal(new Set(plan.systemIds).size, 3);
    assert.equal(plan.faults.length, 3);
  }
});

test('round plan: diagnosis is always uniquely solvable', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const plan = generateRoundPlan(seed);
    const matching = FAULT_MODES.filter((m) =>
      Object.entries(m.sig).every(([k, v]) => plan.evidence[k] === v));
    assert.equal(matching.length, 3, `seed ${seed}: ${matching.length} modes match the evidence`);
    for (const m of matching) {
      assert.ok(plan.faults.some((f) => f.modeId === m.id),
        `seed ${seed}: ${m.id} matches but was not selected`);
    }
    for (const id of plan.systemIds) {
      const forSystem = matching.filter((m) => m.system === id);
      assert.equal(forSystem.length, 1, `seed ${seed}: ${id} has ${forSystem.length} matching modes`);
    }
  }
});

test('round plan: every signature spans two different consoles', () => {
  for (const mode of FAULT_MODES) {
    const consoles = new Set(Object.keys(mode.sig).map((k) => READINGS[k].console));
    assert.equal(consoles.size, 2, `${mode.id} signature is readable from a single console`);
  }
});

test('round plan: every repair needs two different consoles', () => {
  for (const mode of FAULT_MODES) {
    const holders = new Set(mode.params.map((p) => p.holder));
    assert.equal(holders.size, 2, `${mode.id} repair is assemblable from a single console`);
    assert.equal(mode.params.length, 2);
    for (const p of mode.params) {
      assert.ok(CONSOLES[p.holder], `${mode.id} holder ${p.holder} is not a console`);
      assert.ok(p.options.length >= 2, `${mode.id}.${p.key} needs a real choice`);
    }
  }
});

test('round plan: solutions are in range and deterministic', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const plan = generateRoundPlan(seed);
    for (const f of plan.faults) {
      const mode = FAULT_MODES.find((m) => m.id === f.modeId);
      for (const p of mode.params) {
        assert.ok(p.options.includes(f.solution[p.key]), `seed ${seed} ${f.modeId}.${p.key} out of range`);
      }
    }
  }
  assert.deepEqual(generateRoundPlan(987654), generateRoundPlan(987654));
});

test('round plan: never needs the impossible fallback', () => {
  let fallbacks = 0;
  for (let seed = 1; seed <= 3000; seed++) if (generateRoundPlan(seed).fallback) fallbacks++;
  assert.equal(fallbacks, 0, `${fallbacks}/3000 seeds fell back`);
});

test('duties: every reading and action is reachable at every room size', () => {
  for (let n = RULES.minPlayers; n <= RULES.maxPlayers; n++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const { playerConsoles, resolved } = assignDuties(ids);
    const seenR = new Set();
    const seenA = new Set();
    for (const id of ids) {
      assert.ok(playerConsoles[id].length >= 1, `n=${n}: a player has no console`);
      for (const c of playerConsoles[id]) {
        consoleReadings(c, resolved).forEach((r) => seenR.add(r));
        consoleActions(c, resolved).forEach((a) => seenA.add(a));
      }
    }
    for (const key of Object.keys(READINGS)) {
      assert.ok(seenR.has(key), `n=${n}: reading ${key} is unreachable`);
    }
    const allActions = new Set(Object.values(CONSOLES).flatMap((c) => c.actions));
    for (const a of allActions) assert.ok(seenA.has(a), `n=${n}: action ${a} is unreachable`);
  }
});

test('duties: 7-8 player rooms staff the secondary consoles', () => {
  for (const n of [7, 8]) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const { playerConsoles } = assignDuties(ids);
    const flat = Object.values(playerConsoles).flat();
    assert.ok(flat.includes('ENG2'), `n=${n}: COOLANT MANIFOLD unstaffed`);
    if (n === 8) {
      assert.ok(flat.includes('LIFE2'), 'n=8: ENVIRONMENTAL unstaffed');
      for (const id of ids) assert.equal(playerConsoles[id].length, 1, 'n=8 should be one console each');
    }
    if (n === 7) {
      // LIFE2 is not a separate seat at 7 players, so it folds into LIFE.
      const lifeSeat = ids.find((id) => playerConsoles[id].includes('LIFE'));
      assert.ok(playerConsoles[lifeSeat].includes('LIFE2'),
        'n=7: ENVIRONMENTAL must fold into LIFE SUPPORT, not vanish');
      for (const id of ids) {
        assert.ok(playerConsoles[id].length <= 2, 'n=7 seats should carry at most 2 consoles');
      }
    }
  }
});
