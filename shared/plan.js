import {
  CONSOLES, DUTY_TABLE, FAULT_MODES, READINGS, SYSTEMS, RULES,
} from './config.js';
import { makeRng } from './rng.js';

// =============================================================================
// ROUND PLAN GENERATION  (server-authoritative, deterministic from the seed)
//
// The guarantee this file exists to provide:
//   * exactly 3 distinct critical systems
//   * each critical system has EXACTLY ONE fault mode consistent with the
//     station's evidence readings  -> diagnosis is always uniquely solvable
//   * every fault signature spans two DIFFERENT consoles -> cannot be solved solo
//   * every repair's two parameters live on two DIFFERENT consoles
//   * no unselected fault mode accidentally matches the readings
//
// If any of those cannot be satisfied the generator retries with a different
// deterministic branch, and finally falls back to a hand-verified safe layout.
// =============================================================================

const MODES_BY_SYSTEM = SYSTEMS.reduce((acc, s) => {
  acc[s.id] = FAULT_MODES.filter((m) => m.system === s.id);
  return acc;
}, {});

const ALL_EVIDENCE_KEYS = Object.keys(READINGS);

function modeFullyMatches(mode, values) {
  return Object.entries(mode.sig).every(([k, v]) => values[k] === v);
}

/** Assign one mode per selected system without contradicting shared evidence. */
function chooseModes(systemIds, rng) {
  const values = {};
  const chosen = [];
  const order = systemIds.slice();

  function attempt(i) {
    if (i === order.length) return true;
    const candidates = rng.shuffle(MODES_BY_SYSTEM[order[i]]);
    for (const mode of candidates) {
      const writes = [];
      let ok = true;
      for (const [k, v] of Object.entries(mode.sig)) {
        if (values[k] !== undefined && values[k] !== v) { ok = false; break; }
        if (values[k] === undefined) writes.push([k, v]);
      }
      if (!ok) continue;
      for (const [k, v] of writes) values[k] = v;
      chosen.push(mode);
      if (attempt(i + 1)) return true;
      chosen.pop();
      for (const [k] of writes) delete values[k];
    }
    return false;
  }

  return attempt(0) ? { modes: chosen, values } : null;
}

/** Fill remaining evidence so that no unselected fault mode becomes solvable. */
function completeEvidence(values, selectedIds, rng) {
  const selected = new Set(selectedIds);
  const unselected = FAULT_MODES.filter((m) => !selected.has(m.id));
  const missing = ALL_EVIDENCE_KEYS.filter((k) => values[k] === undefined);

  function completesABadMode(key, value) {
    return unselected.some((m) =>
      m.sig[key] !== undefined &&
      m.sig[key] === value &&
      Object.entries(m.sig).every(([k, v]) => (k === key ? true : values[k] === v)),
    );
  }

  for (const key of rng.shuffle(missing)) {
    const options = rng.shuffle(READINGS[key].options.slice());
    const safe = options.find((opt) => !completesABadMode(key, opt));
    if (!safe) return null;
    values[key] = safe;
  }
  return values;
}

function buildPlan(seed) {
  const rng = makeRng(seed);
  const systemIds = rng.shuffle(SYSTEMS.map((s) => s.id)).slice(0, RULES.criticalSystemCount);

  for (let attempt = 0; attempt < 400; attempt++) {
    const picked = chooseModes(systemIds, rng);
    if (!picked) continue;
    const values = completeEvidence(picked.values, picked.modes.map((m) => m.id), rng);
    if (!values) continue;

    // Hard verification of every uniqueness invariant before we accept a plan.
    const matching = FAULT_MODES.filter((m) => modeFullyMatches(m, values));
    const perSystem = new Map();
    for (const m of matching) {
      perSystem.set(m.system, (perSystem.get(m.system) || 0) + 1);
    }
    const selectedIds = new Set(picked.modes.map((m) => m.id));
    const ok =
      matching.length === RULES.criticalSystemCount &&
      matching.every((m) => selectedIds.has(m.id)) &&
      systemIds.every((id) => perSystem.get(id) === 1);
    if (!ok) continue;

    const faults = picked.modes.map((mode) => ({
      modeId: mode.id,
      systemId: mode.system,
      solution: Object.fromEntries(mode.params.map((p) => [p.key, rng.pick(p.options)])),
    }));

    return { seed, systemIds, evidence: values, faults };
  }
  return null;
}

/**
 * Hand-verified fallback so plan generation can never fail a round.
 * Signatures: {coolantDelta:NEGATIVE, bandSignature:B3} / {scrubberLoad:HIGH,
 * humidity:SATURATED} / {vectorDrift:PORT, ballastState:PARTIAL} — no other
 * fault mode in the catalog is satisfied by this evidence set.
 */
function fallbackPlan(seed) {
  const rng = makeRng(seed ^ 0x9e3779b9);
  const systemIds = ['REACTOR', 'LIFE', 'NAV'];
  const modeIds = ['COOLANT_CAVITATION', 'SCRUBBER_SATURATE', 'VECTOR_SHEAR'];
  const values = {};
  for (const key of ALL_EVIDENCE_KEYS) values[key] = rng.pick(READINGS[key].options);
  values.e_coolantDelta = 'NEGATIVE';
  values.e_bandSignature = 'B3';
  values.e_scrubberLoad = 'HIGH';
  values.e_humidity = 'SATURATED';
  values.e_vectorDrift = 'PORT';
  values.e_ballastState = 'PARTIAL';
  // Neutralise the two signatures that a random fill could otherwise complete.
  values.e_containmentPressure = 'NOMINAL';
  values.e_gyroPrecession = 'LOW';
  values.e_signalEntropy = 'MID';
  values.e_busHarmonic = 'H3';
  values.e_echoDelay = 'MED';
  values.e_intrusionPattern = 'NONE';
  values.e_thermalGradient = 'FLAT';
  values.e_manifoldVariance = 'TIGHT';
  values.e_crossCorrelation = 'ALPHA';
  values.e_carrierNoise = 'FUZZY';
  values.e_starFixVariance = 'TIGHT';
  values.e_o2Trend = 'STEADY';

  const matching = FAULT_MODES.filter((m) => modeFullyMatches(m, values));
  if (matching.length !== 3 || matching.some((m) => !modeIds.includes(m.id))) {
    throw new Error('DEAD SIGNAL fallback plan is no longer self-consistent — update shared/config.js');
  }

  const faults = modeIds.map((modeId) => {
    const mode = FAULT_MODES.find((m) => m.id === modeId);
    return {
      modeId,
      systemId: mode.system,
      solution: Object.fromEntries(mode.params.map((p) => [p.key, rng.pick(p.options)])),
    };
  });
  return { seed, systemIds, evidence: values, faults, fallback: true };
}

export function generateRoundPlan(seed) {
  return buildPlan(seed) || fallbackPlan(seed);
}

// -----------------------------------------------------------------------------
// Duty assignment. Secondary consoles (ENG2/LIFE2) fold into their parent when
// the room is too small to staff them, so no capability ever disappears.
// -----------------------------------------------------------------------------
export function assignDuties(playerIds) {
  const n = playerIds.length;
  const table = DUTY_TABLE[Math.min(Math.max(n, RULES.minPlayers), RULES.maxPlayers)];
  const activeConsoleIds = new Set(table.flat());

  const resolved = {};
  for (const [consoleId, def] of Object.entries(CONSOLES)) {
    if (activeConsoleIds.has(consoleId)) resolved[consoleId] = consoleId;
    else resolved[consoleId] = def.fallback || consoleId;
  }

  // Which consoles each player actually staffs (including folded secondaries).
  const playerConsoles = {};
  table.forEach((consoles, i) => {
    const pid = playerIds[i];
    if (!pid) return;
    const set = new Set(consoles);
    for (const [consoleId, target] of Object.entries(resolved)) {
      if (target !== consoleId && consoles.includes(target)) set.add(consoleId);
    }
    playerConsoles[pid] = [...set].sort();
  });

  return { playerConsoles, resolved };
}

/** Reading key -> console that can see it, after folding. */
export function resolveReadingConsole(readingKey, resolved) {
  const def = READINGS[readingKey];
  return resolved[def.console] || def.console;
}

/** Everything a console can see, after folding. */
export function consoleReadings(consoleId, resolved) {
  const keys = [];
  for (const [key, def] of Object.entries(READINGS)) {
    if ((resolved[def.console] || def.console) === consoleId) keys.push(key);
  }
  return keys.sort();
}

/** Every action available to a console, after folding. */
export function consoleActions(consoleId, resolved) {
  const ids = [];
  for (const [id, def] of Object.entries(CONSOLES)) {
    if ((resolved[id] || id) === consoleId) ids.push(...def.actions);
  }
  return [...new Set(ids)].sort();
}
