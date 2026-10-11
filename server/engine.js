import {
  ACTIONS, ANOMALY_TYPES, CONSOLES, FAULT_BY_ID, PHASES, PRECISION_READINGS, READINGS, RULES,
  SYSTEMS, SYSTEM_BY_ID, SYSTEM_STATUS, VALID_TRANSITIONS, VERSION,
} from '../shared/config.js';
import { generateRoundPlan, assignDuties, consoleReadings, consoleActions, resolveReadingConsole } from '../shared/plan.js';
import { makeRng } from '../shared/rng.js';
import { newId, newToken, seatLabel } from '../shared/ids.js';

// =============================================================================
// AUTHORITATIVE GAME ENGINE
// -----------------------------------------------------------------------------
// Everything that decides what is true lives here. Clients are projections.
//
//  * private state is never included in another player's view (viewFor)
//  * every mutation goes through submitAction / setPhase, both validated
//  * the timer is a server timestamp pair, never a client-decremented counter
//  * identical requests are deduplicated by uid, so a penalty applies once
// =============================================================================

const now0 = () => Date.now();

/** Deep merge so nested balance groups (RULES.repair, RULES.bleed) can be overridden. */
export function deepMerge(base, patch) {
  if (!patch) return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object'
      ? deepMerge(base[k], v) : v;
  }
  return out;
}

function uid() { return newId('ev'); }

export class Engine {
  constructor({ code, hostName, hostToken, hostConnectionId, overrides = {}, log = console, clock = now0 } = {}) {
    if (!code) throw new Error('engine requires a room code');
    this.log = log;
    this.clock = clock;
    this.overrides = overrides;
    this.R = deepMerge(RULES, overrides.rules);
    this.id = newId('room');
    this.code = code;
    this.createdAt = clock();
    this.phase = PHASES.WAITING_ROOM;
    this.players = new Map();
    this.order = [];
    this.sharedEvents = [];
    this.round = null;
    this.roundNumber = 0;
    this.hostId = null;
    this.hostToken = hostToken || newToken();
    this.joined = this.addPlayer(hostName, hostConnectionId);
    this.hostId = this.joined.player.id;
  }

  // ---------------------------------------------------------------- lifecycle
  addPlayer(name, connectionId, existingId = null) {
    const clean = String(name || '').trim().slice(0, 24);
    if (!clean) return { error: { code: 'NAME_REQUIRED', message: 'Enter a display name.' } };
    if (this.players.size >= this.R.maxPlayers) {
      return { error: { code: 'ROOM_FULL', message: `Room is full (${this.R.maxPlayers} players max).` } };
    }
    const id = existingId || newId('pl');
    if (this.players.has(id)) return { error: { code: 'DUPLICATE', message: 'Player already seated.' } };
    const player = {
      id, name: clean, token: newToken(), seat: this.order.length,
      connectionId: connectionId || null, connected: true, ready: false,
      joinedAt: this.clock(), lastSeen: this.clock(),
      consoles: [],
      stats: { correctDiagnoses: 0, repairs: 0, harmful: 0, invalid: 0, coordActions: 0, contribution: 0, responseTimes: [] },
      privateEvents: [],
    };
    this.players.set(id, player);
    this.order.push(id);
    this.reassignDuties();
    this.pushEvent({ kind: 'LOBBY', level: 'info', text: `${clean} joined the station.` });
    return { player };
  }

  reassignDuties() {
    const ids = this.order.filter((id) => this.players.has(id));
    const { playerConsoles } = assignDuties(ids);
    for (const id of ids) this.players.get(id).consoles = playerConsoles[id] || [];
    this.dutyResolution = assignDuties(ids).resolved;
  }

  removePlayer(playerId, reason = 'left') {
    const p = this.players.get(playerId);
    if (!p) return;
    this.players.delete(playerId);
    this.order = this.order.filter((id) => id !== playerId);
    for (const [i, id] of this.order.entries()) this.players.get(id).seat = i;
    this.pushEvent({ kind: 'LOBBY', level: 'info', text: `${p.name} ${reason} the station.` });
    this.reassignDuties();
    if (this.hostId === playerId) this.transferHost('previous host left');
  }

  /** Deterministic host transfer: earliest join, tie-broken by lowest id. */
  transferHost(reason) {
    const candidates = [...this.players.values()].sort((a, b) =>
      a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1));
    const next = candidates[0];
    this.hostId = next ? next.id : null;
    if (next) this.pushEvent({ kind: 'HOST', level: 'warn', text: `HOST TRANSFER → ${next.name} (${reason}).` });
    return next;
  }

  setConnected(playerId, connected, connectionId = null) {
    const p = this.players.get(playerId);
    if (!p) return null;
    p.connected = connected;
    p.lastSeen = this.clock();
    if (connectionId) p.connectionId = connectionId;
    if (!connected) {
      p.ready = false;
      this.pushEvent({ kind: 'PRESENCE', level: 'warn', text: `${p.name} lost connection.` });
      if (this.hostId === playerId && this.phase === PHASES.WAITING_ROOM) this.transferHost('host disconnected');
    } else {
      this.pushEvent({ kind: 'PRESENCE', level: 'ok', text: `${p.name} reconnected.` });
    }
    return p;
  }

  heartbeat(playerId) {
    const p = this.players.get(playerId);
    if (p) { p.lastSeen = this.clock(); if (!p.connected) this.setConnected(playerId, true); }
    return p;
  }

  // ------------------------------------------------------------------- phases
  canTransition(to) { return (VALID_TRANSITIONS[this.phase] || []).includes(to); }

  setPhase(to, actorId = null) {
    if (!this.canTransition(to)) {
      return { error: { code: 'BAD_PHASE', message: `Cannot move ${this.phase} → ${to}.` } };
    }
    const prev = this.phase;
    this.phase = to;
    this.pushEvent({ kind: 'PHASE', level: 'info', text: `Phase: ${prev} → ${to}` });
    if (to === PHASES.PLAYING) this.beginPlay();
    if (to === PHASES.RESULTS) this.finishRound();
    return { ok: true, from: prev, to, actorId };
  }

  setReady(playerId, ready) {
    const p = this.players.get(playerId);
    if (!p) return { error: { code: 'NO_PLAYER', message: 'Unknown player.' } };
    if (this.phase !== PHASES.WAITING_ROOM) return { error: { code: 'BAD_PHASE', message: 'Readiness only applies in the lobby.' } };
    p.ready = !!ready;
    this.pushEvent({ kind: 'LOBBY', level: 'info', text: `${p.name} is ${p.ready ? 'READY' : 'not ready'}.` });
    return { ok: true, ready: p.ready };
  }

  startRound(playerId) {
    if (playerId !== this.hostId) return { error: { code: 'NOT_HOST', message: 'Only the host can start the round.' } };
    if (this.phase !== PHASES.WAITING_ROOM) return { error: { code: 'BAD_PHASE', message: `Round cannot start during ${this.phase}.` } };
    const seated = [...this.players.values()];
    if (seated.length < this.R.minPlayers) {
      return { error: { code: 'NOT_ENOUGH_PLAYERS', message: `Need at least ${this.R.minPlayers} players.` } };
    }
    const ready = seated.filter((p) => p.ready && p.connected);
    if (ready.length < this.R.minPlayers) {
      return { error: { code: 'NOT_ENOUGH_READY', message: `Need at least ${this.R.minPlayers} connected players marked READY.` } };
    }
    return this.setPhase(PHASES.BRIEFING, playerId);
  }

  // ------------------------------------------------------------- round setup
  generateRound() {
    this.roundNumber += 1;
    const seed = (Date.now() ^ (this.roundNumber * 0x9e3779b1) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const plan = generateRoundPlan(seed);
    const rng = makeRng(seed ^ 0x51ed270b);

    const systems = {};
    for (const f of plan.faults) {
      const mode = FAULT_BY_ID[f.modeId];
      systems[f.systemId] = {
        systemId: f.systemId,
        status: SYSTEM_STATUS.FAULTED,
        modeId: f.modeId,
        modeName: mode.name,
        solution: f.solution,
        disprovenModes: [],
        disprovenPairs: [],
        chargedMisses: 0,
        interlockUntil: 0,
        isolateUntil: 0,
        lastDiagnosisAt: 0,
        stabilisedAt: 0,
      };
    }

    const durationMs = this.R.roundDurationMs;
    const count = this.R.anomaly.scheduleCount[Math.min(Math.max(this.players.size, 2), 8)] || 3;
    const schedule = [];
    const types = ['SIGNAL_GHOST', 'CONTROL_SWAP', 'CASCADE_FAILURE'];
    for (let i = 0; i < count; i++) {
      const frac = 0.12 + (i * (0.62 / Math.max(1, count - 1 || 1))) + rng.next() * 0.05;
      schedule.push({
        at: Math.round(frac * durationMs),
        type: types[(i + rng.int(types.length)) % types.length],
        fired: false,
      });
    }
    schedule.sort((a, b) => a.at - b.at);

    this.round = {
      number: this.roundNumber,
      seed,
      plan,
      systems,
      criticalIds: plan.systemIds.slice(),
      evidence: plan.evidence,
      integrity: this.R.startIntegrity,
      startedAt: 0,
      endsAt: 0,
      durationMs,
      controls: { gridLoad: 'NOMINAL', scrubberRate: 'NOMINAL', attitude: 'CENTER' },
      shieldBoostUntil: 0,
      manifoldFlushUntil: 0,
      controlLocks: {},
      disabledActions: {},
      ghosts: new Map(),
      swaps: new Map(),
      anomalies: [],
      anomalySchedule: schedule,
      lastAnomalyAt: -Infinity,
      revealedReqs: {},
      publicReqs: [],
      lastStabilisedAt: 0,
      precision: {
        p_o2Ppm: rng.range(18_400, 21_600),
        p_vectorError: Math.round(rng.range(2, 480) / 10) / 10,
      },
      processedUids: new Map(),
      lastRequest: new Map(),
      uses: {},
      cooldowns: {},
      alerts: [],
      outcome: null,
      score: 0,
      breakdown: null,
      awards: [],
      lastBleedAt: 0,
    };
    for (const p of this.players.values()) {
      p.stats = { correctDiagnoses: 0, repairs: 0, harmful: 0, invalid: 0, coordActions: 0, contribution: 0, responseTimes: [] };
      p.privateEvents = [];
    }
    return this.round;
  }

  beginPlay() {
    if (!this.round) this.generateRound();
    const t = this.clock();
    this.round.startedAt = t;
    this.round.endsAt = t + this.round.durationMs;
    this.round.lastBleedAt = t;
    this.pushEvent({ kind: 'ROUND', level: 'critical', text: `ROUND ${this.round.number} — ${this.round.criticalIds.length} CRITICAL SYSTEMS FAILING. Stabilise all of them.` });
    for (const id of this.round.criticalIds) {
      this.round.alerts.push({ id: uid(), at: t, systemId: id, text: `${SYSTEM_BY_ID[id].name} FAULT DETECTED`, level: 'critical' });
    }
  }

  finishRound(now = this.clock()) {
    const r = this.round;
    if (!r || r.outcome) return;
    const stabilised = r.criticalIds.filter((id) => r.systems[id].status === SYSTEM_STATUS.STABILISED);
    const won = stabilised.length === r.criticalIds.length && r.integrity > 0;
    r.outcome = won ? 'VICTORY' : 'DEFEAT';
    r.endReason = won ? 'ALL_SYSTEMS_STABILISED' : (r.integrity <= 0 ? 'INTEGRITY_ZERO' : 'TIME_EXPIRED');
    const b = this.computeScore(now);
    r.breakdown = b.breakdown;
    r.score = b.total;
    r.awards = this.computeAwards();
    this.pushEvent({
      kind: 'RESULT', level: won ? 'ok' : 'critical',
      text: won ? `STATION SAVED — score ${b.total}` : `STATION LOST — ${r.endReason}`,
    });
  }

  // -------------------------------------------------------------------- tick
  tick(now = this.clock()) {
    if (this.phase === PHASES.BRIEFING && this.round && !this.round.startedAt) {
      if (now - (this.briefingStartedAt || 0) >= this.R.briefingMs) {
        this.briefingStartedAt = 0;
        this.setPhase(PHASES.PLAYING);
      }
    }
    if (this.phase !== PHASES.PLAYING || !this.round) return;
    const r = this.round;

    // Authoritative bleed.
    const dt = Math.max(0, now - r.lastBleedAt) / 1000;
    r.lastBleedAt = now;
    if (dt > 0) {
      const rate = this.bleedPerSecond(now);
      r.integrity = Math.max(0, r.integrity - rate * dt);
    }

    this.expireAnomalies(now);
    this.fireScheduledAnomalies(now);

    if (r.integrity <= 0) { r.integrity = 0; this.setPhase(PHASES.RESULTS); return; }
    if (now >= r.endsAt) { this.setPhase(PHASES.RESULTS); return; }

    const allStable = r.criticalIds.every((id) => r.systems[id].status === SYSTEM_STATUS.STABILISED);
    if (allStable) this.setPhase(PHASES.RESULTS);
  }

  bleedPerSecond(now = this.clock()) {
    const r = this.round;
    if (!r) return 0;
    let total = 0;
    for (const id of r.criticalIds) {
      const s = r.systems[id];
      if (s.status === SYSTEM_STATUS.STABILISED) continue;
      if (s.isolateUntil > now) continue;
      let rate = this.R.bleed.perSecond[id] || 0.05;
      if (s.status === SYSTEM_STATUS.DIAGNOSED) rate *= this.R.bleed.diagnosedMultiplier;
      if (id === 'REACTOR') {
        rate *= this.R.bleed.gridLoadReactorMultiplier[r.controls.gridLoad] ?? 1;
        if (r.manifoldFlushUntil > now) rate *= this.R.bleed.manifoldFlushReactorMultiplier;
      }
      if (id === 'LIFE') rate *= this.R.bleed.scrubberLifeMultiplier[r.controls.scrubberRate] ?? 1;
      total += rate;
    }
    total += this.R.bleed.gridLoadGlobalAdd[r.controls.gridLoad] ?? 0;
    return total;
  }

  /** Active modifiers, surfaced by SYSTEMS ANALYSIS → CORRELATE. */
  modifiersFor(systemId, now = this.clock()) {
    const r = this.round;
    const out = [];
    if (!r) return out;
    if (systemId === 'REACTOR') {
      if (r.controls.scrubberRate !== 'NOMINAL') {
        out.push(`SCRUBBER ${r.controls.scrubberRate}: required COOLANT FLOW ${r.controls.scrubberRate === 'HIGH' ? '+1' : '−1'}.`);
      }
      out.push(`GRID LOAD ${r.controls.gridLoad}: reactor bleed ×${this.R.bleed.gridLoadReactorMultiplier[r.controls.gridLoad]}.`);
      if (r.manifoldFlushUntil > now) out.push('MANIFOLD FLUSH active: reactor bleed reduced.');
    }
    if (systemId === 'LIFE') {
      out.push(`SCRUBBER ${r.controls.scrubberRate}: life-support bleed ×${this.R.bleed.scrubberLifeMultiplier[r.controls.scrubberRate]}.`);
      if (r.controls.gridLoad === 'HIGH') out.push('CASCADE: committing the LIFE SUPPORT repair at GRID LOAD HIGH spikes NAVIGATION (−6 integrity).');
    }
    if (systemId === 'NAV') {
      out.push(`ATTITUDE ${r.controls.attitude}: ${r.controls.attitude === 'CENTER' ? 'repairs permitted.' : 'REPAIRS BLOCKED until attitude is CENTER.'}`);
    }
    if (systemId === 'SHIELDS' && r.shieldBoostUntil > now) {
      out.push('CASCADE: SHIELD BOOST charging — the SHIELD GRID repair cannot be committed yet.');
    }
    if (systemId === 'REACTOR' && r.controls.gridLoad === 'HIGH') {
      out.push('CASCADE: committing the REACTOR repair at GRID LOAD HIGH spikes POWER DISTRIBUTION (−6 integrity).');
    }
    const s = r.systems[systemId];
    if (s && s.isolateUntil > now) out.push(`ISOLATED for ${Math.ceil((s.isolateUntil - now) / 1000)}s — bleed suspended, repair control disabled.`);
    return out;
  }

  /** The value a repair parameter actually needs, after documented cascades. */
  effectiveSolution(systemId, paramKey) {
    const r = this.round;
    const s = r?.systems?.[systemId];
    if (!s) return undefined;
    const raw = s.solution[paramKey];
    if (raw === undefined) return undefined;
    if (systemId === 'REACTOR' && paramKey === 'flow') {
      const mode = FAULT_BY_ID[s.modeId];
      const param = mode.params.find((p) => p.key === 'flow');
      // Only COOLANT CAVITATION has a flow dial; the cascade cannot apply elsewhere.
      if (!param) return raw;
      const idx = param.options.indexOf(raw);
      let shift = 0;
      if (r.controls.scrubberRate === 'HIGH') shift = 1;
      if (r.controls.scrubberRate === 'LOW') shift = -1;
      if (shift && idx >= 0) {
        return param.options[Math.min(param.options.length - 1, Math.max(0, idx + shift))];
      }
    }
    return raw;
  }

  // ----------------------------------------------------------------- actions
  playerHasAction(player, actionId) {
    const def = ACTIONS[actionId];
    if (!def) return false;
    if (def.console === '*') return true;
    return player.consoles.includes(def.console);
  }

  submitAction(playerId, request, now = this.clock()) {
    const p = this.players.get(playerId);
    if (!p) return this.fail('NO_PLAYER', 'Unknown player.');
    if (!p.connected) return this.fail('DISCONNECTED', 'You are not connected.');
    if (this.phase !== PHASES.PLAYING) return this.fail('BAD_PHASE', `Actions are only accepted during PLAYING (now ${this.phase}).`);
    const r = this.round;
    if (!r) return this.fail('NO_ROUND', 'No active round.');

    const actionId = String(request?.actionId || '');
    const actionUid = String(request?.actionUid || '');
    const payload = request?.payload && typeof request.payload === 'object' ? request.payload : {};

    // Idempotency: a retried uid returns the original result, never a 2nd effect.
    if (actionUid && r.processedUids.has(actionUid)) {
      return { ...r.processedUids.get(actionUid), replayed: true };
    }
    // Anti-spam: an identical request inside the window is rejected, never re-penalised.
    const sig = `${playerId}|${actionId}|${JSON.stringify(payload)}`;
    const last = r.lastRequest.get(sig);
    if (last && now - last < this.R.antiSpam.identicalRequestWindowMs) {
      return this.fail('DUPLICATE', 'Identical request already in flight — ignored, no penalty applied.');
    }
    r.lastRequest.set(sig, now);

    // CONTROL SWAP: the server itself remaps the control and says so.
    let effectiveActionId = actionId;
    let remapped = false;
    const swap = r.swaps.get(playerId);
    if (swap && swap.expiresAt > now && (swap.a === actionId || swap.b === actionId)) {
      effectiveActionId = swap.a === actionId ? swap.b : swap.a;
      remapped = true;
    }

    if (!this.playerHasAction(p, effectiveActionId)) {
      p.stats.invalid += 1;
      return this.fail('FORBIDDEN', `Your console cannot operate ${effectiveActionId}.`);
    }

    const def = ACTIONS[effectiveActionId];
    const lockKey = def.console;
    if (lockKey && lockKey !== '*' && r.controlLocks[lockKey] > now) {
      return this.fail('CONTROL_LOCKED', `${CONSOLES[lockKey]?.name || lockKey} controls are locked for ${Math.ceil((r.controlLocks[lockKey] - now) / 1000)}s.`);
    }
    if (r.disabledActions[effectiveActionId] > now) {
      return this.fail('ACTION_DISABLED', `${def.label} is unavailable for ${Math.ceil((r.disabledActions[effectiveActionId] - now) / 1000)}s.`);
    }
    const cdKey = `${playerId}:${effectiveActionId}`;
    if (r.cooldowns[cdKey] > now) {
      return this.fail('COOLDOWN', `${def.label} recharging — ${Math.ceil((r.cooldowns[cdKey] - now) / 1000)}s.`);
    }
    const useKey = `${playerId}:${effectiveActionId}`;
    const used = r.uses[useKey] || 0;
    if (Number.isFinite(def.uses) && used >= def.uses) {
      return this.fail('NO_USES', `${def.label} has no uses left.`);
    }

    const result = this.applyAction(p, effectiveActionId, payload, now, { remapped });
    if (result.ok) {
      r.cooldowns[cdKey] = now + this.cooldownFor(effectiveActionId, def);
      if (Number.isFinite(def.uses)) r.uses[useKey] = used + 1;
      if (result.coordEffect) p.stats.coordActions += 1;
      this.recordResponseTime(p, now);
    } else if (result.chargeToStats === 'harmful') {
      p.stats.harmful += 1;
    } else if (result.chargeToStats === 'invalid') {
      p.stats.invalid += 1;
    }

    const response = { ok: result.ok, actionId: effectiveActionId, requestedActionId: actionId, remapped, ...result };
    delete response.chargeToStats;
    if (actionUid) {
      r.processedUids.set(actionUid, response);
      if (r.processedUids.size > 400) {
        const oldest = r.processedUids.keys().next().value;
        r.processedUids.delete(oldest);
      }
    }
    return response;
  }

  cooldownFor(actionId, def) {
    if (actionId === 'diagnose') return this.R.repair.diagnosisPlayerCooldownMs;
    if (actionId === 'repair') return this.R.repair.repairPlayerCooldownMs;
    return def.cooldownMs || 0;
  }

  fail(code, message, extra = {}) {
    return { ok: false, error: { code, message }, ...extra };
  }

  recordResponseTime(player, now) {
    const alerts = this.round?.alerts || [];
    const recent = alerts.filter((a) => now - a.at < 20_000 && now >= a.at);
    for (const a of recent) {
      if (!a.responded) a.responded = new Set();
      if (!a.responded.has(player.id)) {
        a.responded.add(player.id);
        player.stats.responseTimes.push(now - a.at);
      }
    }
  }

  applyAction(player, actionId, payload, now, ctx = {}) {
    const r = this.round;
    switch (actionId) {
      case 'diagnose': return this.doDiagnose(player, payload, now);
      case 'repair': return this.doRepair(player, payload, now);
      case 'setGridLoad': return this.doGridLoad(player, payload, now);
      case 'setScrubberRate': return this.doScrubber(player, payload, now);
      case 'calibrateAttitude': return this.doAttitude(player, payload, now);
      case 'signalLock': return this.doSignalLock(player, payload, now);
      case 'purgeNoise': return this.doPurgeNoise(player, payload, now);
      case 'medPurge': return this.doMedPurge(player, payload, now);
      case 'isolate': return this.doIsolate(player, payload, now);
      case 'shieldBoost': return this.doShieldBoost(player, now);
      case 'sealHull': return this.doSealHull(player, now);
      case 'manifoldFlush': return this.doManifoldFlush(player, now);
      case 'scram': return this.doScram(player, payload, now);
      case 'crossCheck': return this.doCrossCheck(player, payload, now);
      case 'correlate': return this.doCorrelate(player, payload, now);
      case 'traceMapping': return this.doTraceMapping(player, payload, now);
      default: return this.fail('UNKNOWN_ACTION', `No handler for ${actionId}.`);
    }
  }

  // ---- diagnosis -----------------------------------------------------------
  doDiagnose(player, payload, now) {
    const r = this.round;
    const systemId = String(payload.systemId || '');
    const modeId = String(payload.modeId || '');
    const s = r.systems[systemId];
    if (!s) return this.fail('NOT_CRITICAL', `${systemId || 'that system'} is not a critical system this round.`);
    if (s.status === SYSTEM_STATUS.STABILISED) return this.fail('ALREADY_REPAIRED', 'That system is already stabilised.');
    if (s.status === SYSTEM_STATUS.DIAGNOSED) return this.fail('ALREADY_DIAGNOSED', `Already diagnosed: ${s.modeName}.`);
    const mode = FAULT_BY_ID[modeId];
    if (!mode || mode.system !== systemId) return this.fail('BAD_HYPOTHESIS', 'That fault mode does not belong to that system.');
    if (now - s.lastDiagnosisAt < this.R.repair.diagnosisSystemGapMs) {
      return this.fail('TOO_FAST', 'Another crew member is already committing a diagnosis for that system.');
    }
    s.lastDiagnosisAt = now;

    if (s.disprovenModes.includes(modeId)) {
      return this.fail('ALREADY_DISPROVEN', `${mode.name} was already disproven. No penalty applied.`);
    }
    if (modeId === s.modeId) {
      s.status = SYSTEM_STATUS.DIAGNOSED;
      player.stats.correctDiagnoses += 1;
      player.stats.contribution += this.R.score.correctDiagnosis;
      this.revealRequirements(s);
      this.pushEvent({ kind: 'DIAGNOSIS', level: 'ok', text: `${player.name}: ${SYSTEM_BY_ID[systemId].name} diagnosed — ${mode.name}. Bleed halved, repair requirements released.` });
      r.alerts.push({ id: uid(), at: now, systemId, text: `${SYSTEM_BY_ID[systemId].name}: ${mode.name} CONFIRMED`, level: 'ok' });
      return { ok: true, message: `CORRECT — ${mode.name}. Repair requirements released.`, score: this.R.score.correctDiagnosis };
    }
    s.disprovenModes.push(modeId);
    r.integrity = Math.max(0, r.integrity - this.R.penalty.wrongDiagnosis);
    this.pushEvent({ kind: 'DIAGNOSIS', level: 'warn', text: `${player.name}: ${mode.name} DISPROVEN for ${SYSTEM_BY_ID[systemId].name}. −${this.R.penalty.wrongDiagnosis} integrity.` });
    return {
      ok: false, chargeToStats: 'harmful',
      error: { code: 'WRONG_DIAGNOSIS', message: `${mode.name} is not it. Marked disproven for the whole crew. −${this.R.penalty.wrongDiagnosis} integrity.` },
      integrity: r.integrity,
    };
  }

  revealRequirements(s) {
    const r = this.round;
    const mode = FAULT_BY_ID[s.modeId];
    for (const p of mode.params) {
      const readingKey = `req_${s.systemId}_${p.key}`;
      const value = this.effectiveSolution(s.systemId, p.key);
      const entry = { readingKey, systemId: s.systemId, paramKey: p.key, label: p.label, value, options: p.options, holder: p.holder };
      (r.revealedReqs[p.holder] ||= []).push(entry);
    }
  }

  // ---- repair --------------------------------------------------------------
  doRepair(player, payload, now) {
    const r = this.round;
    const systemId = String(payload.systemId || '');
    const s = r.systems[systemId];
    if (!s) return this.fail('NOT_CRITICAL', 'Not a critical system this round.');
    const controlConsole = SYSTEM_BY_ID[systemId].control;
    if (!player.consoles.includes(controlConsole)) {
      return this.fail('FORBIDDEN', `Only the ${CONSOLES[controlConsole].name} console can commit the ${SYSTEM_BY_ID[systemId].name} repair.`);
    }
    if (s.status === SYSTEM_STATUS.STABILISED) return this.fail('ALREADY_REPAIRED', 'That system is already stabilised — repair cannot be applied twice.');
    if (s.status !== SYSTEM_STATUS.DIAGNOSED) return this.fail('NOT_DIAGNOSED', 'Diagnose the fault before repairing it.');
    if (s.interlockUntil > now) return this.fail('INTERLOCK', `Repair interlock tripped — ${Math.ceil((s.interlockUntil - now) / 1000)}s.`);

    const prereq = this.prereqFailure(systemId, now);
    if (prereq) return prereq;

    const mode = FAULT_BY_ID[s.modeId];
    const submitted = {};
    for (const p of mode.params) {
      const v = payload.values?.[p.key];
      if (v === undefined || !p.options.includes(String(v))) {
        return this.fail('BAD_PARAMS', `${p.label} must be one of ${p.options.join(', ')}.`);
      }
      submitted[p.key] = String(v);
    }
    const pairKey = mode.params.map((p) => `${p.key}=${submitted[p.key]}`).sort().join('|');
    if (s.disprovenPairs.includes(pairKey)) {
      return this.fail('ALREADY_DISPROVEN', 'That exact combination was already disproven. No penalty applied.');
    }

    const correct = mode.params.every((p) => this.effectiveSolution(systemId, p.key) === submitted[p.key]);
    if (correct) {
      s.status = SYSTEM_STATUS.STABILISED;
      s.stabilisedAt = now;
      player.stats.repairs += 1;
      let gained = this.R.score.correctRepair;
      let coordinated = false;
      if (r.lastStabilisedAt && now - r.lastStabilisedAt <= this.R.score.coordinatedWindowMs) {
        gained += this.R.score.coordinatedBonus;
        coordinated = true;
      }
      r.lastStabilisedAt = now;
      player.stats.contribution += gained;
      this.pushEvent({
        kind: 'REPAIR', level: 'ok',
        text: `${player.name}: ${SYSTEM_BY_ID[systemId].name} STABILISED.${coordinated ? ' COORDINATED REPAIR BONUS.' : ''} +${gained}`,
      });
      r.alerts.push({ id: uid(), at: now, systemId, text: `${SYSTEM_BY_ID[systemId].name} STABILISED`, level: 'ok' });
      this.applyCascadeOnRepair(systemId, player, now);
      return { ok: true, message: `${SYSTEM_BY_ID[systemId].name} STABILISED.${coordinated ? ' Coordinated bonus!' : ''}`, score: gained, integrity: r.integrity };
    }

    s.disprovenPairs.push(pairKey);
    if (s.chargedMisses < this.R.repair.wrongPairsChargedMax) {
      s.chargedMisses += 1;
      r.integrity = Math.max(0, r.integrity - this.R.penalty.wrongRepair);
      if (s.chargedMisses >= this.R.repair.wrongPairsChargedMax) {
        s.interlockUntil = now + this.R.repair.interlockMs;
        this.pushEvent({ kind: 'REPAIR', level: 'critical', text: `${SYSTEM_BY_ID[systemId].name} repair interlock TRIPPED — locked for ${this.R.repair.interlockMs / 1000}s.` });
      }
      return {
        ok: false, chargeToStats: 'harmful', integrity: r.integrity,
        error: { code: 'WRONG_REPAIR', message: `Combination rejected and marked disproven. −${this.R.penalty.wrongRepair} integrity (${s.chargedMisses}/${this.R.repair.wrongPairsChargedMax} charged).` },
      };
    }
    return this.fail('INTERLOCK', 'Repair interlock tripped — recalibrate before another attempt.');
  }

  prereqFailure(systemId, now) {
    const r = this.round;
    if (systemId === 'NAV' && r.controls.attitude !== 'CENTER') {
      return this.fail('PREREQ', 'ATTITUDE must be CENTER before the NAVIGATION repair can be committed.');
    }
    if (systemId === 'SHIELDS' && r.shieldBoostUntil > now) {
      return this.fail('PREREQ', `SHIELD BOOST is charging — wait ${Math.ceil((r.shieldBoostUntil - now) / 1000)}s before committing the SHIELD GRID repair.`);
    }
    const lock = r.controlLocks[SYSTEM_BY_ID[systemId].control];
    if (lock > now) return this.fail('CONTROL_LOCKED', `Repair control disabled for ${Math.ceil((lock - now) / 1000)}s.`);
    return null;
  }

  /** Documented cascades: never un-stabilise a system, always announced. */
  applyCascadeOnRepair(systemId, player, now) {
    const r = this.round;
    if (r.controls.gridLoad === 'HIGH' && systemId === 'LIFE') {
      r.integrity = Math.max(0, r.integrity - 6);
      this.pushEvent({ kind: 'CASCADE', level: 'critical', text: '▲ CASCADE: LIFE SUPPORT repair under GRID LOAD HIGH spiked NAVIGATION. −6 integrity.' });
    }
    if (r.controls.gridLoad === 'HIGH' && systemId === 'REACTOR') {
      r.integrity = Math.max(0, r.integrity - 6);
      this.pushEvent({ kind: 'CASCADE', level: 'critical', text: '▲ CASCADE: REACTOR repair under GRID LOAD HIGH spiked POWER DISTRIBUTION. −6 integrity.' });
    }
  }

  // ---- interconnected utility controls -------------------------------------
  doGridLoad(player, payload, now) {
    const r = this.round;
    const v = String(payload.value || '');
    if (!ACTIONS.setGridLoad.options.includes(v)) return this.fail('BAD_PARAMS', 'GRID LOAD must be LOW, NOMINAL or HIGH.');
    if (r.controls.gridLoad === v) return this.fail('NO_CHANGE', `GRID LOAD is already ${v}.`);
    r.controls.gridLoad = v;
    this.revealReqsForGrid(now);
    this.pushEvent({
      kind: 'CONTROL', level: 'warn', coord: true,
      text: `${player.name} set GRID LOAD → ${v}. ${v === 'HIGH' ? 'Precise telemetry released to LIFE SUPPORT and NAVIGATION; carrier band MASKED on COMMUNICATIONS; station bleed +0.02/s.' : v === 'LOW' ? 'Carrier band readable on COMMUNICATIONS; precise telemetry withdrawn; reactor bleed ×1.25.' : 'Nominal distribution restored.'}`,
    });
    return { ok: true, coordEffect: true, message: `GRID LOAD → ${v}. Other consoles updated.`, value: v };
  }

  doScrubber(player, payload, now) {
    const r = this.round;
    const v = String(payload.value || '');
    if (!ACTIONS.setScrubberRate.options.includes(v)) return this.fail('BAD_PARAMS', 'SCRUBBER RATE must be LOW, NOMINAL or HIGH.');
    if (r.controls.scrubberRate === v) return this.fail('NO_CHANGE', `SCRUBBER RATE is already ${v}.`);
    r.controls.scrubberRate = v;
    this.revealReqsForGrid(now);
    this.pushEvent({
      kind: 'CASCADE', level: 'warn', coord: true,
      text: `${player.name} set SCRUBBER RATE → ${v}. ${v === 'NOMINAL' ? 'Reactor coolant headroom nominal.' : `Reactor coolant headroom changed: required COOLANT FLOW shifts ${v === 'HIGH' ? '+1' : '−1'}.`}`,
    });
    return { ok: true, coordEffect: true, message: `SCRUBBER RATE → ${v}. Reactor requirement recalculated.`, value: v };
  }

  /** Requirement readouts track cascades, so they always show the live value. */
  revealReqsForGrid(now) {
    const r = this.round;
    for (const list of Object.values(r.revealedReqs)) {
      for (const entry of list) entry.value = this.effectiveSolution(entry.systemId, entry.paramKey);
    }
    for (const entry of r.publicReqs) entry.value = this.effectiveSolution(entry.systemId, entry.paramKey);
  }

  doAttitude(player, payload, now) {
    const r = this.round;
    const v = String(payload.value || '');
    if (!ACTIONS.calibrateAttitude.options.includes(v)) return this.fail('BAD_PARAMS', 'ATTITUDE must be PORT, CENTER or STARBOARD.');
    if (r.controls.attitude === v) return this.fail('NO_CHANGE', `ATTITUDE is already ${v}.`);
    r.controls.attitude = v;
    this.pushEvent({
      kind: 'CONTROL', level: v === 'CENTER' ? 'ok' : 'warn', coord: true,
      text: `${player.name} set ATTITUDE → ${v}. ${v === 'CENTER' ? 'COMMUNICATIONS can read the BAND SIGNATURE; NAVIGATION repairs unlocked.' : 'BAND SIGNATURE unreadable on COMMUNICATIONS; NAVIGATION repairs BLOCKED.'}`,
    });
    return { ok: true, coordEffect: true, message: `ATTITUDE → ${v}.`, value: v };
  }

  doSignalLock(player, payload, now) {
    const r = this.round;
    const band = String(payload.value || '');
    const systemId = String(payload.systemId || '');
    if (!ACTIONS.signalLock.options.includes(band)) return this.fail('BAD_PARAMS', 'Choose band B1, B2 or B3.');
    if (r.controls.attitude !== 'CENTER') {
      return this.fail('PREREQ', 'No star fix — NAVIGATION must set ATTITUDE to CENTER first.');
    }
    const trueBand = r.evidence.e_bandSignature;
    if (band !== trueBand) {
      return { ok: true, coordEffect: false, message: `NO LOCK — carrier rejected band ${band}. No integrity cost.`, locked: false };
    }
    let revealed = null;
    const s = r.systems[systemId];
    if (s && s.status === SYSTEM_STATUS.DIAGNOSED) {
      const mode = FAULT_BY_ID[s.modeId];
      for (const p of mode.params) {
        const key = `req_${s.systemId}_${p.key}`;
        if (!r.publicReqs.some((e) => e.readingKey === key)) {
          revealed = { readingKey: key, systemId: s.systemId, paramKey: p.key, label: p.label, value: this.effectiveSolution(s.systemId, p.key), options: p.options, holder: p.holder };
          r.publicReqs.push(revealed);
          break;
        }
      }
    }
    this.pushEvent({
      kind: 'CONTROL', level: 'ok', coord: true,
      text: `${player.name} locked carrier ${band}.${revealed ? ` Broadcast to all consoles: ${SYSTEM_BY_ID[revealed.systemId].name} ${revealed.label} = ${revealed.value}.` : ' Band confirmed.'}`,
    });
    return { ok: true, coordEffect: true, locked: true, message: `CARRIER LOCKED on ${band}.${revealed ? ` ${revealed.label} = ${revealed.value} broadcast to the crew.` : ''}`, revealed };
  }

  doPurgeNoise(player, payload, now) {
    return this.clearPlayerAnomaly(player, payload, now, 'purged by COMMS');
  }

  doMedPurge(player, payload, now) {
    return this.clearPlayerAnomaly(player, payload, now, 'purged by ENVIRONMENTAL');
  }

  clearPlayerAnomaly(player, payload, now, how) {
    const r = this.round;
    const target = this.players.get(String(payload.playerId || ''));
    if (!target) return this.fail('BAD_PARAMS', 'Choose a crew member.');
    const hadGhost = r.ghosts.get(target.id);
    const hadSwap = r.swaps.get(target.id);
    if (!hadGhost && !hadSwap) return this.fail('NOTHING_TO_PURGE', `${target.name} has no active personal anomaly.`);
    let cleared = [];
    if (hadGhost) { r.ghosts.delete(target.id); cleared.push('SIGNAL GHOST'); }
    if (hadSwap) { r.swaps.delete(target.id); cleared.push('CONTROL SWAP'); }
    this.resolveAnomalies(cleared, target, now);
    player.stats.contribution += this.R.score.anomalyResolved;
    this.pushEvent({ kind: 'ANOMALY', level: 'ok', coord: true, text: `${player.name} ${how}: ${cleared.join(' + ')} cleared from ${target.name}. +${this.R.score.anomalyResolved}` });
    this.pushPrivate(target, { kind: 'ANOMALY', level: 'ok', text: `Your ${cleared.join(' and ')} was cleared by ${player.name}. Readings and controls are trustworthy again.` });
    return { ok: true, coordEffect: true, message: `${cleared.join(' + ')} cleared from ${target.name}.` };
  }

  doIsolate(player, payload, now) {
    const r = this.round;
    const systemId = String(payload.systemId || '');
    const s = r.systems[systemId];
    if (!s) {
      r.integrity = Math.max(0, r.integrity - this.R.penalty.failedEmergency);
      this.pushEvent({ kind: 'EMERGENCY', level: 'critical', text: `${player.name} attempted isolation on a non-critical system. MAJOR FAILURE −${this.R.penalty.failedEmergency} integrity.` });
      return { ok: false, chargeToStats: 'harmful', integrity: r.integrity, error: { code: 'FAILED_EMERGENCY', message: `${systemId || 'that system'} is not a bleeding critical system. −${this.R.penalty.failedEmergency} integrity.` } };
    }
    if (s.status === SYSTEM_STATUS.STABILISED) {
      r.integrity = Math.max(0, r.integrity - this.R.penalty.failedEmergency);
      this.pushEvent({ kind: 'EMERGENCY', level: 'critical', text: `${player.name} isolated an already stabilised system. MAJOR FAILURE −${this.R.penalty.failedEmergency} integrity.` });
      return { ok: false, chargeToStats: 'harmful', integrity: r.integrity, error: { code: 'FAILED_EMERGENCY', message: 'That system is already stabilised — isolation was wasted. −' + this.R.penalty.failedEmergency + ' integrity.' } };
    }
    s.isolateUntil = now + this.R.bleed.isolateSuspensionMs;
    const controlConsole = SYSTEM_BY_ID[systemId].control;
    r.controlLocks[controlConsole] = Math.max(r.controlLocks[controlConsole] || 0, now + this.R.bleed.isolateSuspensionMs);
    this.pushEvent({ kind: 'EMERGENCY', level: 'warn', coord: true, text: `${player.name} isolated ${SYSTEM_BY_ID[systemId].name}: bleed suspended 30s, but ${CONSOLES[controlConsole].name} repair controls are DISABLED for 30s.` });
    return { ok: true, coordEffect: true, message: `${SYSTEM_BY_ID[systemId].name} isolated. Bleed suspended 30s; its repair control is locked for 30s.` };
  }

  doShieldBoost(player, now) {
    const r = this.round;
    r.integrity = Math.min(100, r.integrity + this.R.bleed.shieldBoostIntegrity);
    r.shieldBoostUntil = now + 25_000;
    r.disabledActions.signalLock = now + 25_000;
    this.pushEvent({ kind: 'EMERGENCY', level: 'ok', coord: true, text: `${player.name} ran SHIELD BOOST: +${this.R.bleed.shieldBoostIntegrity} integrity, but SIGNAL LOCK is disabled 25s and the SHIELD GRID repair is blocked while it charges.` });
    return { ok: true, coordEffect: true, message: `+${this.R.bleed.shieldBoostIntegrity} integrity. SIGNAL LOCK disabled 25s; SHIELDS repair blocked until the boost finishes.`, integrity: r.integrity };
  }

  doSealHull(player, now) {
    const r = this.round;
    r.integrity = Math.min(100, r.integrity + this.R.bleed.sealHullIntegrity);
    r.controlLocks.LIFE = now + 20_000;
    this.pushEvent({ kind: 'EMERGENCY', level: 'ok', coord: true, text: `${player.name} sealed the hull: +${this.R.bleed.sealHullIntegrity} integrity, LIFE SUPPORT controls disabled 20s.` });
    return { ok: true, coordEffect: true, message: `+${this.R.bleed.sealHullIntegrity} integrity. LIFE SUPPORT controls locked 20s.`, integrity: r.integrity };
  }

  doManifoldFlush(player, now) {
    const r = this.round;
    r.manifoldFlushUntil = now + this.R.bleed.manifoldFlushMs;
    r.controlLocks.ENG = now + 15_000;
    this.pushEvent({ kind: 'CONTROL', level: 'warn', coord: true, text: `${player.name} flushed the coolant manifold: reactor bleed ×${this.R.bleed.manifoldFlushReactorMultiplier} for 20s, ENGINEERING controls locked 15s.` });
    return { ok: true, coordEffect: true, message: 'Reactor bleed reduced 20s. ENGINEERING controls locked 15s.' };
  }

  doScram(player, payload, now) {
    const r = this.round;
    const systemId = String(payload.systemId || '');
    const s = r.systems[systemId];
    if (!s || s.status === SYSTEM_STATUS.STABILISED) {
      r.integrity = Math.max(0, r.integrity - this.R.penalty.failedEmergency);
      return { ok: false, chargeToStats: 'harmful', integrity: r.integrity, error: { code: 'FAILED_EMERGENCY', message: 'SCRAM target must be an unstabilised critical system. −' + this.R.penalty.failedEmergency + ' integrity.' } };
    }
    r.integrity = Math.max(0, r.integrity - this.R.bleed.scramIntegrityCost);
    s.status = SYSTEM_STATUS.STABILISED;
    s.stabilisedAt = now;
    player.stats.repairs += 1;
    player.stats.contribution += this.R.score.correctRepair;
    r.controlLocks.ENG = now + 40_000;
    r.controlLocks.ENG2 = now + 40_000;
    this.pushEvent({ kind: 'EMERGENCY', level: 'critical', text: `${player.name} SCRAMMED ${SYSTEM_BY_ID[systemId].name} — stabilised, −${this.R.bleed.scramIntegrityCost} integrity, ALL engineering controls dark for 40s.` });
    return { ok: true, coordEffect: true, message: `${SYSTEM_BY_ID[systemId].name} force-stabilised. −${this.R.bleed.scramIntegrityCost} integrity, engineering dark 40s.`, integrity: r.integrity };
  }

  doCrossCheck(player, payload, now) {
    const r = this.round;
    const target = this.players.get(String(payload.playerId || ''));
    if (!target) return this.fail('BAD_PARAMS', 'Choose a crew member to cross-check.');
    if (target.id === player.id) return this.fail('BAD_PARAMS', 'You cannot cross-check your own console.');
    const key = String(payload.readingKey || '');
    const visible = this.visibleReadingKeys(target);
    if (!visible.includes(key)) return this.fail('BAD_PARAMS', `${target.name} has no reading called ${key}.`);
    const ghost = r.ghosts.get(target.id);
    const diverges = !!ghost && ghost.readingKey === key && ghost.expiresAt > now;
    const label = this.readingLabel(target, key);
    if (diverges) {
      ghost.detected = true;
      player.stats.contribution += this.R.score.anomalyResolved;
      this.pushEvent({ kind: 'ANOMALY', level: 'warn', coord: true, text: `${player.name} cross-checked ${target.name}: ${label} DIVERGES from station telemetry. Purge it (COMMS or ENVIRONMENTAL) to restore the true value. +${this.R.score.anomalyResolved}` });
      this.pushPrivate(target, { kind: 'ANOMALY', level: 'warn', text: `SYSTEMS ANALYSIS confirmed your ${label} is corrupted. Ask COMMS to purge your noise.` });
      return { ok: true, coordEffect: true, diverges: true, message: `DIVERGE — ${target.name}'s ${label} is corrupted. Purge to restore the true value.` };
    }
    this.pushEvent({ kind: 'ANOMALY', level: 'info', text: `${player.name} cross-checked ${target.name}: ${label} VERIFIED against station telemetry.` });
    return { ok: true, diverges: false, message: `VERIFIED — ${target.name}'s ${label} matches station telemetry.` };
  }

  doCorrelate(player, payload, now) {
    const systemId = String(payload.systemId || '');
    if (!SYSTEM_BY_ID[systemId]) return this.fail('BAD_PARAMS', 'Unknown system.');
    const mods = this.modifiersFor(systemId, now);
    this.pushPrivate(player, { kind: 'ANALYSIS', level: 'info', text: `CORRELATE ${SYSTEM_BY_ID[systemId].name}: ${mods.length ? mods.join(' ') : 'no active modifiers.'}` });
    return { ok: true, message: `CORRELATE ${SYSTEM_BY_ID[systemId].name}`, modifiers: mods };
  }

  doTraceMapping(player, payload, now) {
    const r = this.round;
    const target = this.players.get(String(payload.playerId || ''));
    if (!target) return this.fail('BAD_PARAMS', 'Choose a crew member.');
    const swap = r.swaps.get(target.id);
    if (!swap || swap.expiresAt <= now) return this.fail('NOTHING_TO_TRACE', `${target.name} has no active mapping anomaly.`);
    swap.revealed = true;
    player.stats.contribution += this.R.score.anomalyResolved;
    const msg = `${target.name}'s ${ACTIONS[swap.a]?.label || swap.a} and ${ACTIONS[swap.b]?.label || swap.b} are REMAPPED to each other.`;
    this.pushEvent({ kind: 'ANOMALY', level: 'ok', coord: true, text: `${player.name} traced the mapping: ${msg} +${this.R.score.anomalyResolved}` });
    return { ok: true, coordEffect: true, message: msg, swap: { a: swap.a, b: swap.b } };
  }

  // --------------------------------------------------------------- anomalies
  fireScheduledAnomalies(now) {
    const r = this.round;
    const elapsed = now - r.startedAt;
    const remaining = r.endsAt - now;
    for (const item of r.anomalySchedule) {
      if (item.fired) continue;
      if (elapsed < item.at) continue;
      item.fired = true;
      if (remaining < this.R.anomaly.noNewInFinalMs) continue;
      if (now - r.lastAnomalyAt < this.R.anomaly.minGapMs) continue;
      if (this.activeAnomalies(now).length >= this.R.anomaly.maxConcurrent) continue;
      if (this.activeAnomalies(now).some((a) => a.type === item.type)) continue;
      if (this.startAnomaly(item.type, now)) r.lastAnomalyAt = now;
    }
  }

  activeAnomalies(now = this.clock()) {
    return this.round.anomalies.filter((a) => a.expiresAt > now);
  }

  startAnomaly(type, now) {
    const r = this.round;
    if (!r) return false;
    // The overlap policy is enforced here, at the single creation point, so no
    // code path (scheduler, cascade, future callers) can exceed it.
    const live = this.activeAnomalies(now);
    if (live.length >= this.R.anomaly.maxConcurrent) return false;
    if (live.some((a) => a.type === type)) return false;

    const connected = [...this.players.values()].filter((p) => p.connected);
    if (!connected.length) return false;

    if (type === 'SIGNAL_GHOST') {
      const candidates = [];
      for (const p of connected) {
        for (const key of this.ghostableReadingKeys(p)) {
          // Never corrupt both repair values of the same system at once.
          if (this.ghostBlocksRequirement(p, key)) continue;
          candidates.push({ p, key });
        }
      }
      if (!candidates.length) return false;
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const trueValue = this.trueReadingValue(chosen.p, chosen.key);
      const options = this.readingOptions(chosen.p, chosen.key);
      const shown = options.filter((o) => o !== trueValue)[Math.floor(Math.random() * (options.length - 1))] ?? trueValue;
      r.ghosts.set(chosen.p.id, {
        readingKey: chosen.key, trueValue, shownValue: shown,
        expiresAt: now + this.R.anomaly.ghostDurationMs, detected: false,
      });
      r.anomalies.push({ id: uid(), type, playerId: chosen.p.id, readingKey: chosen.key, startedAt: now, expiresAt: now + this.R.anomaly.ghostDurationMs });
      this.pushEvent({ kind: 'ANOMALY', level: 'warn', text: `${ANOMALY_TYPES.SIGNAL_GHOST.name} detected somewhere on the station — one crew reading is unverified.` });
      this.pushPrivate(chosen.p, { kind: 'ANOMALY', level: 'warn', text: `${ANOMALY_TYPES.SIGNAL_GHOST.playerFacing} Affected: ${this.readingLabel(chosen.p, chosen.key)}.` });
      return true;
    }

    if (type === 'CONTROL_SWAP') {
      const swappable = connected.filter((p) => this.swappableActions(p).length >= 2);
      if (!swappable.length) return false;
      const target = swappable[Math.floor(Math.random() * swappable.length)];
      const acts = this.swappableActions(target);
      const a = acts[Math.floor(Math.random() * acts.length)];
      let b = acts[Math.floor(Math.random() * acts.length)];
      if (a === b) b = acts.find((x) => x !== a);
      r.swaps.set(target.id, { a, b, expiresAt: now + this.R.anomaly.swapDurationMs, revealed: false });
      r.anomalies.push({ id: uid(), type, playerId: target.id, a, b, startedAt: now, expiresAt: now + this.R.anomaly.swapDurationMs });
      this.pushEvent({ kind: 'ANOMALY', level: 'warn', text: `${ANOMALY_TYPES.CONTROL_SWAP.name} detected — a crew member's control mapping is unreliable.` });
      this.pushPrivate(target, { kind: 'ANOMALY', level: 'warn', text: `${ANOMALY_TYPES.CONTROL_SWAP.playerFacing} Two of your controls are affected.` });
      return true;
    }

    if (type === 'CASCADE_FAILURE') {
      // Force a documented dependency live by pushing grid load HIGH.
      if (r.controls.gridLoad !== 'HIGH') {
        r.controls.gridLoad = 'HIGH';
        this.revealReqsForGrid(now);
      }
      r.anomalies.push({ id: uid(), type, startedAt: now, expiresAt: now + 45_000 });
      this.pushEvent({ kind: 'ANOMALY', level: 'critical', text: `${ANOMALY_TYPES.CASCADE_FAILURE.name}: GRID LOAD forced to HIGH. Repairing REACTOR or LIFE SUPPORT now will spike another system. Drop the grid or delay the commit.` });
      return true;
    }
    return false;
  }

  expireAnomalies(now) {
    const r = this.round;
    for (const [pid, g] of [...r.ghosts]) {
      if (g.expiresAt <= now) {
        r.ghosts.delete(pid);
        const p = this.players.get(pid);
        if (p) this.pushPrivate(p, { kind: 'ANOMALY', level: 'ok', text: `SIGNAL GHOST expired — ${this.readingLabel(p, g.readingKey)} is trustworthy again.` });
      }
    }
    for (const [pid, s] of [...r.swaps]) {
      if (s.expiresAt <= now) {
        r.swaps.delete(pid);
        const p = this.players.get(pid);
        if (p) this.pushPrivate(p, { kind: 'ANOMALY', level: 'ok', text: 'MAPPING RESTORED — your normal controls have returned.' });
        this.pushEvent({ kind: 'ANOMALY', level: 'ok', text: 'Control mapping restored to normal.' });
      }
    }
    r.anomalies = r.anomalies.filter((a) => a.expiresAt > now);
  }

  resolveAnomalies(cleared, target, now) {
    const r = this.round;
    r.anomalies = r.anomalies.filter((a) => a.playerId !== target.id || a.expiresAt <= now);
  }

  // ------------------------------------------------- private reading access
  visibleReadingKeys(player) {
    const keys = [];
    for (const c of player.consoles) keys.push(...consoleReadings(c, this.dutyResolution));
    for (const c of player.consoles) {
      for (const entry of this.round?.revealedReqs?.[c] || []) keys.push(entry.readingKey);
    }
    if (this.round && this.round.controls.gridLoad === 'HIGH') {
      for (const def of Object.values(PRECISION_READINGS)) {
        const target = this.dutyResolution?.[def.console] || def.console;
        if (player.consoles.includes(target)) keys.push(def.key);
      }
    }
    return [...new Set(keys)];
  }

  /** Readings a SIGNAL GHOST may corrupt: evidence and repair requirements only. */
  ghostableReadingKeys(player) {
    const keys = [];
    for (const c of player.consoles) keys.push(...consoleReadings(c, this.dutyResolution));
    for (const c of player.consoles) {
      for (const entry of this.round?.revealedReqs?.[c] || []) keys.push(entry.readingKey);
    }
    return [...new Set(keys)];
  }

  readingOptions(player, key) {
    if (PRECISION_READINGS[key]) return null;
    if (READINGS[key]) return READINGS[key].options;
    const entry = Object.values(this.round?.revealedReqs || {}).flat().find((e) => e.readingKey === key);
    return entry ? entry.options : [];
  }

  readingLabel(player, key) {
    if (PRECISION_READINGS[key]) return PRECISION_READINGS[key].label;
    if (READINGS[key]) return READINGS[key].label;
    const entry = Object.values(this.round?.revealedReqs || {}).flat().find((e) => e.readingKey === key);
    return entry ? `${SYSTEM_BY_ID[entry.systemId].name} ${entry.label}` : key;
  }

  trueReadingValue(player, key) {
    const r = this.round;
    if (!r) return null;
    if (PRECISION_READINGS[key]) {
      return r.controls.gridLoad === PRECISION_READINGS[key].requiresGrid ? r.precision[key] : null;
    }
    if (READINGS[key]) {
      // The carrier band needs a star fix AND a quiet bus. Both are documented
      // cross-player dependencies, not hidden penalties.
      if (READINGS[key].attitudeGated) {
        if (r.controls.attitude !== 'CENTER') return 'NO FIX';
        if (r.controls.gridLoad === 'HIGH') return 'MASKED';
        return r.evidence[key];
      }
      return r.evidence[key];
    }
    const entry = Object.values(r.revealedReqs).flat().find((e) => e.readingKey === key);
    return entry ? entry.value : null;
  }

  /** A ghost may never hide both repair values of one system simultaneously. */
  ghostBlocksRequirement(player, key) {
    const r = this.round;
    if (!key.startsWith('req_')) return false;
    const systemId = key.split('_')[1];
    const s = r.systems[systemId];
    if (!s || s.status === SYSTEM_STATUS.STABILISED) return false;
    const existing = r.ghosts.get(player.id);
    if (!existing || !existing.readingKey.startsWith('req_')) return false;
    return existing.readingKey.split('_')[1] === systemId;
  }

  swappableActions(player) {
    const out = [];
    for (const c of player.consoles) out.push(...consoleActions(c, this.dutyResolution));
    return [...new Set(out)];
  }

  // -------------------------------------------------------------- events/log
  pushEvent(ev) {
    const e = { id: uid(), at: this.clock(), level: 'info', ...ev };
    this.sharedEvents.push(e);
    if (this.sharedEvents.length > this.R.antiSpam.maxEventsKept) this.sharedEvents.shift();
    this.round?.alerts.push({ id: e.id, at: e.at, text: e.text, level: e.level, kind: e.kind });
    if (this.round && this.round.alerts.length > 40) this.round.alerts.shift();
    return e;
  }

  pushPrivate(player, ev) {
    const e = { id: uid(), at: this.clock(), level: 'info', ...ev };
    player.privateEvents.push(e);
    if (player.privateEvents.length > 30) player.privateEvents.shift();
    return e;
  }

  // ------------------------------------------------------------- scoring
  computeScore(now = this.clock()) {
    const r = this.round;
    const timeLeft = Math.max(0, Math.floor((r.endsAt - now) / 1000));
    const integrity = Math.floor(r.integrity);
    let repairs = 0, diagnoses = 0;
    for (const p of this.players.values()) { repairs += p.stats.repairs; diagnoses += p.stats.correctDiagnoses; }
    const stabilised = r.criticalIds.filter((id) => r.systems[id].status === SYSTEM_STATUS.STABILISED).length;
    const coordinated = Math.max(0, stabilised - 1);
    const resolved = r.anomalies.length >= 0 ? this.countResolvedAnomalies() : 0;
    let attempts = 0, successes = 0;
    for (const p of this.players.values()) {
      attempts += p.stats.repairs + p.stats.correctDiagnoses + p.stats.harmful + p.stats.coordActions;
      successes += p.stats.repairs + p.stats.correctDiagnoses + p.stats.coordActions;
    }
    const efficiency = attempts ? successes / attempts : 1;
    const lines = [
      { label: `Repairs committed (${repairs} × ${this.R.score.correctRepair})`, value: repairs * this.R.score.correctRepair },
      { label: `Correct diagnoses (${diagnoses} × ${this.R.score.correctDiagnosis})`, value: diagnoses * this.R.score.correctDiagnosis },
      { label: `Coordinated repair bonuses (${coordinated} × ${this.R.score.coordinatedBonus})`, value: coordinated * this.R.score.coordinatedBonus },
      { label: `Anomalies resolved (${resolved} × ${this.R.score.anomalyResolved})`, value: resolved * this.R.score.anomalyResolved },
      { label: `Time remaining (${timeLeft}s × ${this.R.score.timeBonusPerSecond})`, value: timeLeft * this.R.score.timeBonusPerSecond },
      { label: `Integrity preserved (${integrity} × ${this.R.score.integrityBonusPerPoint})`, value: integrity * this.R.score.integrityBonusPerPoint },
      { label: `Efficiency (${Math.round(efficiency * 100)}% of ${this.R.score.efficiencyBonusMax})`, value: Math.round(efficiency * this.R.score.efficiencyBonusMax) },
    ];
    const total = lines.reduce((a, l) => a + l.value, 0);
    return { total, breakdown: { lines, timeLeft, integrity, efficiency: Math.round(efficiency * 100), stabilised, total: r.criticalIds.length } };
  }

  countResolvedAnomalies() {
    let n = 0;
    for (const p of this.players.values()) {
      for (const e of p.privateEvents) if (e.level === 'ok' && /cleared by|trustworthy again/.test(e.text)) n += 0;
    }
    for (const e of this.sharedEvents) if (e.kind === 'ANOMALY' && e.level === 'ok' && /cleared from|traced the mapping/.test(e.text)) n += 1;
    return n;
  }

  computeAwards() {
    const players = [...this.players.values()];
    const awards = [];
    const median = (arr) => {
      if (!arr.length) return Infinity;
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };
    const responders = players.filter((p) => p.stats.responseTimes.length >= 2);
    if (responders.length) {
      const best = responders.reduce((a, b) => (median(a.stats.responseTimes) <= median(b.stats.responseTimes) ? a : b));
      awards.push({ id: 'fastest', name: 'FASTEST RESPONDER', playerId: best.id, playerName: best.name, detail: `median ${Math.round(median(best.stats.responseTimes) / 100) / 10}s from alert to action` });
    }
    const repairers = players.filter((p) => p.stats.repairs > 0);
    if (repairers.length) {
      const best = repairers.reduce((a, b) => (a.stats.repairs >= b.stats.repairs ? a : b));
      awards.push({ id: 'repairs', name: 'MOST REPAIRS', playerId: best.id, playerName: best.name, detail: `${best.stats.repairs} repair${best.stats.repairs === 1 ? '' : 's'} committed` });
    }
    const coords = players.filter((p) => p.stats.coordActions > 0);
    if (coords.length) {
      const best = coords.reduce((a, b) => (a.stats.coordActions >= b.stats.coordActions ? a : b));
      awards.push({ id: 'coord', name: 'BEST COORDINATOR', playerId: best.id, playerName: best.name, detail: `${best.stats.coordActions} action${best.stats.coordActions === 1 ? '' : 's'} that changed another console` });
    }
    const panics = players.filter((p) => p.stats.harmful + p.stats.invalid > 0);
    if (panics.length) {
      const worst = panics.reduce((a, b) => (a.stats.harmful + a.stats.invalid >= b.stats.harmful + b.stats.invalid ? a : b));
      awards.push({ id: 'panic', name: 'BIGGEST PANIC', playerId: worst.id, playerName: worst.name, detail: `${worst.stats.harmful + worst.stats.invalid} harmful or invalid action${worst.stats.harmful + worst.stats.invalid === 1 ? '' : 's'}` });
    }
    const scorers = players.filter((p) => p.stats.contribution > 0);
    if (scorers.length) {
      const best = scorers.reduce((a, b) => (a.stats.contribution >= b.stats.contribution ? a : b));
      awards.push({ id: 'mvp', name: 'STATION MVP', playerId: best.id, playerName: best.name, detail: `${best.stats.contribution} personal contribution` });
    }
    return awards;
  }

  // ------------------------------------------------------------------ views
  /**
   * The ONLY place a client's payload is assembled. Private data for other
   * players is never referenced here, so it cannot leak.
   */
  viewFor(playerId, now = this.clock()) {
    const me = this.players.get(playerId);
    if (!me) return null;
    const r = this.round;
    const inRound = !!r && (this.phase === PHASES.PLAYING || this.phase === PHASES.RESULTS || this.phase === PHASES.BRIEFING);

    const roster = this.order.filter((id) => this.players.has(id)).map((id) => {
      const p = this.players.get(id);
      return {
        id: p.id, name: p.name, seat: p.seat, ready: p.ready, connected: p.connected,
        isHost: p.id === this.hostId, consoles: p.consoles,
        consoleNames: p.consoles.map((c) => CONSOLES[c]?.name || c),
      };
    });

    const shared = {
      version: VERSION,
      roomId: this.id,
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      hostName: this.players.get(this.hostId)?.name || null,
      roster,
      playerCount: this.players.size,
      maxPlayers: this.R.maxPlayers,
      minPlayers: this.R.minPlayers,
      roundNumber: this.roundNumber,
      events: this.sharedEvents.slice(-30),
      serverNow: now,
      syncIntervalMs: this.R.syncIntervalMs,
      rules: {
        roundDurationMs: this.R.roundDurationMs,
        startIntegrity: this.R.startIntegrity,
        criticalSystemCount: this.R.criticalSystemCount,
        minPlayers: this.R.minPlayers,
        maxPlayers: this.R.maxPlayers,
        penalty: this.R.penalty,
        score: this.R.score,
      },
      manual: null,
      station: null,
    };

    if (inRound && r) {
      shared.manual = this.manualView();
      shared.station = {
        roundNumber: r.number,
        seed: r.seed,
        startedAt: r.startedAt,
        endsAt: r.endsAt,
        durationMs: r.durationMs,
        integrity: Math.round(r.integrity * 10) / 10,
        bleedPerSecond: Math.round(this.bleedPerSecond(now) * 1000) / 1000,
        systems: r.criticalIds.map((id) => {
          const s = r.systems[id];
          return {
            systemId: id,
            name: SYSTEM_BY_ID[id].name,
            short: SYSTEM_BY_ID[id].short,
            accent: SYSTEM_BY_ID[id].accent,
            controlConsole: SYSTEM_BY_ID[id].control,
            status: s.status,
            modeName: s.status === SYSTEM_STATUS.FAULTED ? null : s.modeName,
            disprovenModes: s.disprovenModes.map((m) => FAULT_BY_ID[m].name),
            disprovenPairs: s.disprovenPairs.length,
            chargedMisses: s.chargedMisses,
            interlockUntil: s.interlockUntil,
            isolateUntil: s.isolateUntil,
            progress: s.status === SYSTEM_STATUS.STABILISED ? 100 : s.status === SYSTEM_STATUS.DIAGNOSED ? 50 : 0,
          };
        }),
        alerts: (r.alerts || []).slice(-12).map((a) => ({ id: a.id, at: a.at, text: a.text, level: a.level, systemId: a.systemId || null })),
        anomalies: this.activeAnomalies(now).map((a) => ({
          id: a.id, type: a.type, name: ANOMALY_TYPES[a.type].name, accent: ANOMALY_TYPES[a.type].accent,
          playerName: a.playerId ? this.players.get(a.playerId)?.name || 'a crew member' : null,
          startedAt: a.startedAt, expiresAt: a.expiresAt,
        })),
        controls: { ...r.controls },
        publicReqs: r.publicReqs.map((e) => ({ systemId: e.systemId, systemName: SYSTEM_BY_ID[e.systemId].name, label: e.label, value: e.value })),
      };
      if (this.phase === PHASES.RESULTS) {
        shared.result = {
          outcome: r.outcome, endReason: r.endReason, score: r.score,
          breakdown: r.breakdown, awards: r.awards,
          systems: r.criticalIds.map((id) => ({ systemId: id, name: SYSTEM_BY_ID[id].name, status: r.systems[id].status, modeName: r.systems[id].modeName, solution: r.systems[id].solution })),
          crew: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, ...p.stats })),
        };
      }
    }

    const priv = {
      playerId: me.id,
      name: me.name,
      seat: me.seat,
      isHost: me.id === this.hostId,
      ready: me.ready,
      connected: me.connected,
      consoles: me.consoles.map((c) => ({
        id: c, name: CONSOLES[c].name, subtitle: CONSOLES[c].subtitle, blurb: CONSOLES[c].blurb,
      })),
      readings: [],
      requirements: [],
      actions: [],
      stats: { ...me.stats },
      events: me.privateEvents.slice(-20),
      anomalies: [],
    };

    if (inRound && r) {
      const ghost = r.ghosts.get(me.id);
      for (const key of this.visibleReadingKeys(me)) {
        const isReq = key.startsWith('req_');
        let value = this.trueReadingValue(me, key);
        let unverified = false;
        if (ghost && ghost.readingKey === key && ghost.expiresAt > now) { value = ghost.shownValue; unverified = true; }
        priv.readings.push({
          key,
          label: this.readingLabel(me, key),
          value,
          unverified,
          gated: READINGS[key]?.attitudeGated ? r.controls.attitude !== 'CENTER' : false,
          kind: isReq ? 'requirement' : 'evidence',
        });
      }
      for (const c of me.consoles) {
        for (const e of r.revealedReqs[c] || []) {
          priv.requirements.push({
            systemId: e.systemId, systemName: SYSTEM_BY_ID[e.systemId].name,
            paramKey: e.paramKey, label: e.label, value: e.value, options: e.options,
          });
        }
      }
      const swap = r.swaps.get(me.id);
      const myActions = [...new Set(me.consoles.flatMap((c) => consoleActions(c, this.dutyResolution)))];
      for (const id of myActions) {
        const def = ACTIONS[id];
        priv.actions.push({
          id, label: def.label, kind: def.kind, options: def.options || null,
          purpose: def.purpose, effect: def.effect, risk: def.risk, confirm: !!def.confirm,
          cooldownUntil: r.cooldowns[`${me.id}:${id}`] || 0,
          usesLeft: Number.isFinite(def.uses) ? Math.max(0, def.uses - (r.uses[`${me.id}:${id}`] || 0)) : null,
          lockedUntil: r.controlLocks[def.console] && r.controlLocks[def.console] > now ? r.controlLocks[def.console] : 0,
          disabledUntil: r.disabledActions[id] > now ? r.disabledActions[id] : 0,
          remappedWith: swap && swap.expiresAt > now && (swap.a === id || swap.b === id) ? (swap.a === id ? swap.b : swap.a) : null,
          swapRevealed: swap?.revealed || false,
        });
      }
      // Repair / diagnose meta-controls, gated by console ownership.
      const controllable = r.criticalIds.filter((id) => me.consoles.includes(SYSTEM_BY_ID[id].control));
      priv.repairSystems = controllable.map((id) => {
        const s = r.systems[id];
        const mode = FAULT_BY_ID[s.modeId];
        return {
          systemId: id, systemName: SYSTEM_BY_ID[id].name, status: s.status,
          modeName: s.status === SYSTEM_STATUS.FAULTED ? null : s.modeName,
          params: s.status === SYSTEM_STATUS.DIAGNOSED || s.status === SYSTEM_STATUS.STABILISED
            ? mode.params.map((p) => ({ key: p.key, label: p.label, options: p.options })) : [],
          interlockUntil: s.interlockUntil,
          prereq: this.prereqFailure(id, now)?.error?.message || null,
        };
      });
      priv.diagnosable = r.criticalIds.filter((id) => r.systems[id].status === SYSTEM_STATUS.FAULTED);
      if (ghost && ghost.expiresAt > now) {
        priv.anomalies.push({ type: 'SIGNAL_GHOST', name: ANOMALY_TYPES.SIGNAL_GHOST.name, accent: ANOMALY_TYPES.SIGNAL_GHOST.accent, message: ANOMALY_TYPES.SIGNAL_GHOST.playerFacing, readingKey: ghost.readingKey, detected: !!ghost.detected, expiresAt: ghost.expiresAt });
      }
      if (swap && swap.expiresAt > now) {
        priv.anomalies.push({ type: 'CONTROL_SWAP', name: ANOMALY_TYPES.CONTROL_SWAP.name, accent: ANOMALY_TYPES.CONTROL_SWAP.accent, message: ANOMALY_TYPES.CONTROL_SWAP.playerFacing, a: swap.a, b: swap.b, revealed: !!swap.revealed, expiresAt: swap.expiresAt });
      }
      priv.cooldowns = { diagnose: r.cooldowns[`${me.id}:diagnose`] || 0, repair: r.cooldowns[`${me.id}:repair`] || 0 };
    }

    return { shared, private: priv };
  }

  /** The station manual: public, identical for everyone, always complete. */
  manualView() {
    const r = this.round;
    if (!r) return null;
    return {
      systems: r.criticalIds.map((systemId) => {
        const candidates = FAULT_BY_ID && Object.values(FAULT_BY_ID).filter((m) => m.system === systemId);
        return {
          systemId,
          systemName: SYSTEM_BY_ID[systemId].name,
          controlConsole: CONSOLES[SYSTEM_BY_ID[systemId].control].name,
          prereq: this.prereqText(systemId),
          candidates: candidates.map((m) => ({
            modeId: m.id,
            name: m.name,
            note: m.note,
            signature: Object.entries(m.sig).map(([k, v]) => ({
              readingKey: k, label: READINGS[k].label, value: v,
              console: CONSOLES[READINGS[k].console].name,
            })),
            params: m.params.map((p) => ({ key: p.key, label: p.label, options: p.options, console: CONSOLES[p.holder].name })),
          })),
        };
      }),
      cascades: [
        'SCRUBBER RATE HIGH/LOW shifts the required REACTOR COOLANT FLOW by +1/−1.',
        'Committing the REACTOR or LIFE SUPPORT repair while GRID LOAD is HIGH spikes another system for 6 integrity.',
        'The SHIELD GRID repair is blocked while a SHIELD BOOST is charging.',
        'NAVIGATION repairs require ATTITUDE = CENTER.',
        'BAND SIGNATURE is only readable on COMMUNICATIONS when ATTITUDE = CENTER.',
        'EMERGENCY ISOLATION suspends bleed for 30s but disables that system\'s repair control for 30s.',
      ],
    };
  }

  prereqText(systemId) {
    if (systemId === 'NAV') return 'ATTITUDE must be CENTER.';
    if (systemId === 'SHIELDS') return 'Blocked while SHIELD BOOST is charging.';
    return null;
  }
}
