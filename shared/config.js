// =============================================================================
// DEAD SIGNAL — CENTRAL RULES CONFIGURATION  (v1.0.0)
// -----------------------------------------------------------------------------
// Every balance number, fault mode, manual row, console definition and action
// effect in the game lives in THIS file (or is derived from it). Nothing in
// server/ or client/ hard-codes a gameplay constant.
//
// This module is isomorphic: imported by the authoritative Node server AND
// bundled into the React client. It contains NO secrets.
// =============================================================================

export const VERSION = '1.0.0';
export const GAME_NAME = 'DEAD SIGNAL';
export const TAGLINE = 'THE STATION IS LYING.';

// -----------------------------------------------------------------------------
// 1. BALANCE / RULES TABLE
// -----------------------------------------------------------------------------
export const RULES = {
  // Room
  minPlayers: 2,
  maxPlayers: 8,
  roomCodeLength: 5,

  // Round
  roundDurationMs: 240_000,          // 240 seconds — authoritative
  startIntegrity: 100,
  criticalSystemCount: 3,
  briefingMs: 9_000,                 // briefing phase before PLAYING

  // Integrity bleed from unfixed critical systems (per second)
  bleed: {
    perSecond: { REACTOR: 0.055, LIFE: 0.045, NAV: 0.040, COMMS: 0.040, POWER: 0.050, SHIELDS: 0.045 },
    diagnosedMultiplier: 0.5,        // diagnosing a fault slows its bleed
    gridLoadGlobalAdd: { LOW: 0, NOMINAL: 0, HIGH: 0.02 },
    gridLoadReactorMultiplier: { LOW: 1.25, NOMINAL: 1.0, HIGH: 0.75 },
    scrubberLifeMultiplier: { LOW: 1.5, NOMINAL: 1.0, HIGH: 0.5 },
    manifoldFlushReactorMultiplier: 0.35,
    manifoldFlushMs: 20_000,
    isolateSuspensionMs: 30_000,
    sealHullIntegrity: 4,
    shieldBoostIntegrity: 8,
    scramIntegrityCost: 12,
  },

  // Scoring — the formula is defined here and shown in the results breakdown.
  score: {
    correctDiagnosis: 120,
    correctRepair: 300,
    coordinatedBonus: 75,
    coordinatedWindowMs: 15_000,
    anomalyResolved: 60,
    timeBonusPerSecond: 8,
    integrityBonusPerPoint: 15,
    efficiencyBonusMax: 250,
  },

  // Integrity penalties for mistakes
  penalty: {
    wrongDiagnosis: 5,       // charged once per distinct wrong hypothesis
    wrongRepair: 5,          // charged once per distinct wrong parameter pair
    failedEmergency: 10,     // major failed emergency action
  },

  // Repair / diagnosis flow
  repair: {
    diagnosisPlayerCooldownMs: 5_000,
    diagnosisSystemGapMs: 3_000,
    repairPlayerCooldownMs: 8_000,
    wrongPairsChargedMax: 2,  // after this many charged misses the interlock trips
    interlockMs: 20_000,
  },

  // Anti-spam: identical rejected requests are deduplicated, never re-penalised.
  antiSpam: {
    identicalRequestWindowMs: 1_500,
    maxEventsKept: 60,
  },

  // Anomaly policy
  anomaly: {
    minGapMs: 20_000,             // cooldown between anomaly starts
    maxConcurrent: 2,             // overlap policy
    maxConcurrentPerType: 1,
    noNewInFinalMs: 20_000,       // never start a new anomaly in the last 20s
    ghostDurationMs: 35_000,
    swapDurationMs: 30_000,
    scheduleCount: { 2: 2, 3: 3, 4: 3, 5: 4, 6: 4, 7: 5, 8: 5 },
  },

  // Presence
  presence: {
    heartbeatMs: 10_000,
    disconnectAfterMs: 25_000,
    pruneAfterMs: 60_000,          // remove a disconnected lobby player
    keepDuringPlayMs: 300_000,     // keep a disconnected seat during PLAYING
  },

  // Sync
  syncIntervalMs: 5_000,
};

// -----------------------------------------------------------------------------
// 2. STATION SYSTEMS
// -----------------------------------------------------------------------------
export const SYSTEMS = [
  { id: 'REACTOR',  name: 'REACTOR',             short: 'RCT', control: 'ENG',  accent: '#ff7a45' },
  { id: 'LIFE',     name: 'LIFE SUPPORT',        short: 'LFS', control: 'LIFE', accent: '#4fd1c5' },
  { id: 'NAV',      name: 'NAVIGATION',          short: 'NAV', control: 'NAV',  accent: '#7aa2ff' },
  { id: 'COMMS',    name: 'COMMUNICATIONS',      short: 'COM', control: 'COM',  accent: '#c084fc' },
  { id: 'POWER',    name: 'POWER DISTRIBUTION',  short: 'PWR', control: 'ENG',  accent: '#f5c451' },
  { id: 'SHIELDS',  name: 'SHIELD GRID',         short: 'SHD', control: 'SEC',  accent: '#63e6a8' },
];
export const SYSTEM_BY_ID = Object.fromEntries(SYSTEMS.map((s) => [s.id, s]));

// Repair prerequisites (documented in the manual, enforced by the server).
export const REPAIR_PREREQ = {
  NAV: { action: 'calibrateAttitude', value: 'CENTER', text: 'Attitude must be CENTER before the navigation repair can be committed.' },
};

// -----------------------------------------------------------------------------
// 3. CONSOLES (duties). ENG2 / LIFE2 exist only in 7–8 player rooms and fold
//    back into their parent console in smaller rooms so no capability is lost.
// -----------------------------------------------------------------------------
export const CONSOLES = {
  ENG: {
    id: 'ENG', name: 'ENGINEERING', subtitle: 'Reactor & Power Distribution',
    blurb: 'Holds the repair controls for REACTOR and POWER DISTRIBUTION, and owns the station grid load.',
    readings: ['e_coolantDelta', 'e_busHarmonic'],
    actions: ['setGridLoad'],
    fallback: null,
  },
  ENG2: {
    id: 'ENG2', name: 'COOLANT MANIFOLD', subtitle: 'Secondary engineering station',
    blurb: 'Complementary reactor telemetry. Can flush the manifold to slow reactor bleed, or SCRAM (risky).',
    readings: ['e_manifoldVariance'],
    actions: ['manifoldFlush', 'scram'],
    fallback: 'ENG',
  },
  LIFE: {
    id: 'LIFE', name: 'LIFE SUPPORT', subtitle: 'Atmosphere & environmental',
    blurb: 'Holds the repair control for LIFE SUPPORT. Scrubber rate changes reactor coolant headroom.',
    readings: ['e_o2Trend', 'e_scrubberLoad'],
    actions: ['setScrubberRate'],
    fallback: null,
  },
  LIFE2: {
    id: 'LIFE2', name: 'ENVIRONMENTAL', subtitle: 'Secondary life-support station',
    blurb: 'Hull humidity and seal integrity. Can purge crew anomalies and seal the hull.',
    readings: ['e_humidity'],
    actions: ['medPurge', 'sealHull'],
    fallback: 'LIFE',
  },
  NAV: {
    id: 'NAV', name: 'NAVIGATION', subtitle: 'Trajectory & sensor arrays',
    blurb: 'Holds the repair control for NAVIGATION. Attitude decides whether COMMS can read the carrier band.',
    readings: ['e_vectorDrift', 'e_gyroPrecession', 'e_starFixVariance'],
    actions: ['calibrateAttitude'],
    fallback: null,
  },
  COM: {
    id: 'COM', name: 'COMMUNICATIONS', subtitle: 'Signals & diagnostic hints',
    blurb: 'Holds the repair control for COMMUNICATIONS. Signal lock clarifies clues; purge clears signal ghosts.',
    readings: ['e_bandSignature', 'e_carrierNoise', 'e_echoDelay'],
    actions: ['signalLock', 'purgeNoise'],
    fallback: null,
  },
  SEC: {
    id: 'SEC', name: 'SECURITY', subtitle: 'Shields & emergency isolation',
    blurb: 'Holds the repair control for SHIELD GRID. Isolation stops bleed but locks the repair control.',
    readings: ['e_containmentPressure', 'e_intrusionPattern', 'e_ballastState'],
    actions: ['isolate', 'shieldBoost'],
    fallback: null,
  },
  ANA: {
    id: 'ANA', name: 'SYSTEMS ANALYSIS', subtitle: 'Cross-system diagnostics',
    blurb: 'No repair control. Cross-checks readings to expose signal ghosts, correlates cascade dependencies, traces control remaps.',
    readings: ['e_thermalGradient', 'e_signalEntropy', 'e_crossCorrelation'],
    actions: ['crossCheck', 'correlate', 'traceMapping'],
    fallback: null,
  },
};

// Duty table: consoles per player seat, by room size. 7–8 player rooms give one
// console each (including the secondary stations). Smaller rooms merge.
export const DUTY_TABLE = {
  2: [['ENG', 'NAV', 'ANA'], ['LIFE', 'COM', 'SEC']],
  3: [['ENG', 'NAV'], ['LIFE', 'COM'], ['SEC', 'ANA']],
  4: [['ENG'], ['LIFE'], ['NAV', 'SEC'], ['COM', 'ANA']],
  5: [['ENG'], ['LIFE'], ['NAV'], ['COM'], ['SEC', 'ANA']],
  6: [['ENG'], ['LIFE'], ['NAV'], ['COM'], ['SEC'], ['ANA']],
  7: [['ENG'], ['ENG2'], ['LIFE'], ['NAV'], ['COM'], ['SEC'], ['ANA']],
  8: [['ENG'], ['ENG2'], ['LIFE'], ['LIFE2'], ['NAV'], ['COM'], ['SEC'], ['ANA']],
};

// -----------------------------------------------------------------------------
// 4. PRIVATE EVIDENCE READINGS
//    Each reading is visible on exactly one console. Fault signatures always
//    combine readings from two DIFFERENT consoles, so no player can diagnose
//    alone — communication is load-bearing.
// -----------------------------------------------------------------------------
export const READINGS = {
  e_coolantDelta:        { key: 'e_coolantDelta',        console: 'ENG',   label: 'COOLANT Δ',          options: ['NEGATIVE', 'FLAT', 'POSITIVE'] },
  e_busHarmonic:         { key: 'e_busHarmonic',         console: 'ENG',   label: 'BUS HARMONIC',       options: ['H3', 'H5', 'H7'] },
  e_manifoldVariance:    { key: 'e_manifoldVariance',    console: 'ENG2',  label: 'MANIFOLD VARIANCE',  options: ['TIGHT', 'WIDE'] },
  e_o2Trend:             { key: 'e_o2Trend',             console: 'LIFE',  label: 'O₂ TREND',           options: ['FALLING', 'STEADY', 'RISING'] },
  e_scrubberLoad:        { key: 'e_scrubberLoad',        console: 'LIFE',  label: 'SCRUBBER LOAD',      options: ['LOW', 'MID', 'HIGH'] },
  e_humidity:            { key: 'e_humidity',            console: 'LIFE2', label: 'HULL HUMIDITY',      options: ['DRY', 'NOMINAL', 'SATURATED'] },
  e_vectorDrift:         { key: 'e_vectorDrift',         console: 'NAV',   label: 'VECTOR DRIFT',       options: ['PORT', 'NONE', 'STARBOARD'] },
  e_gyroPrecession:      { key: 'e_gyroPrecession',      console: 'NAV',   label: 'GYRO PRECESSION',    options: ['LOW', 'MID', 'HIGH'] },
  e_starFixVariance:     { key: 'e_starFixVariance',     console: 'NAV',   label: 'STAR FIX VARIANCE',  options: ['TIGHT', 'LOOSE'] },
  e_bandSignature:       { key: 'e_bandSignature',       console: 'COM',   label: 'BAND SIGNATURE',     options: ['B1', 'B2', 'B3'], attitudeGated: true },
  e_carrierNoise:        { key: 'e_carrierNoise',        console: 'COM',   label: 'CARRIER NOISE',      options: ['CLEAN', 'FUZZY', 'SCATTERED'] },
  e_echoDelay:           { key: 'e_echoDelay',           console: 'COM',   label: 'ECHO DELAY',         options: ['SHORT', 'MED', 'LONG'] },
  e_containmentPressure: { key: 'e_containmentPressure', console: 'SEC',   label: 'CONTAINMENT PRESS.', options: ['LOW', 'NOMINAL', 'HIGH'] },
  e_intrusionPattern:    { key: 'e_intrusionPattern',    console: 'SEC',   label: 'INTRUSION PATTERN',  options: ['NONE', 'CYCLIC', 'RANDOM'] },
  e_ballastState:        { key: 'e_ballastState',        console: 'SEC',   label: 'BALLAST STATE',      options: ['LOCKED', 'PARTIAL', 'FREE'] },
  e_thermalGradient:     { key: 'e_thermalGradient',     console: 'ANA',   label: 'THERMAL GRADIENT',   options: ['INWARD', 'FLAT', 'OUTWARD'] },
  e_signalEntropy:       { key: 'e_signalEntropy',       console: 'ANA',   label: 'SIGNAL ENTROPY',     options: ['LOW', 'MID', 'HIGH'] },
  e_crossCorrelation:    { key: 'e_crossCorrelation',    console: 'ANA',   label: 'CROSS CORRELATION',  options: ['ALPHA', 'BETA', 'GAMMA'] },
};

// Precision readouts: only released while GRID LOAD is HIGH. This is the
// payoff half of the grid-load trade-off (the cost is the masked carrier band).
export const PRECISION_READINGS = {
  p_o2Ppm:       { key: 'p_o2Ppm',       console: 'LIFE', label: 'O₂ PPM (precise)',    requiresGrid: 'HIGH' },
  p_vectorError: { key: 'p_vectorError', console: 'NAV',  label: 'VECTOR ERROR (precise)', requiresGrid: 'HIGH' },
};

// -----------------------------------------------------------------------------
// 5. FAULT MODES  (3 per system, 18 total)
//    sig     — the two private evidence values that identify the fault.
//              ALWAYS two different consoles.
//    params  — the two repair targets. ALWAYS two different consoles, so the
//              crew must talk to assemble them. The control that commits the
//              repair is the system's control console (see SYSTEMS[].control).
// -----------------------------------------------------------------------------
export const FAULT_MODES = [
  // ---- REACTOR -------------------------------------------------------------
  { id: 'COOLANT_CAVITATION', system: 'REACTOR', name: 'COOLANT CAVITATION',
    sig: { e_coolantDelta: 'NEGATIVE', e_bandSignature: 'B3' },
    params: [
      { key: 'flow',    label: 'COOLANT FLOW',    options: ['1', '2', '3', '4'], holder: 'ENG' },
      { key: 'channel', label: 'BYPASS CHANNEL',  options: ['A', 'B', 'C'],      holder: 'COM' },
    ],
    note: 'Vapour pockets in the primary loop. Match flow to the manifold demand, then route the bypass.' },

  { id: 'CONTROL_ROD_DRIFT', system: 'REACTOR', name: 'CONTROL ROD DRIFT',
    sig: { e_coolantDelta: 'POSITIVE', e_gyroPrecession: 'HIGH' },
    params: [
      { key: 'rodOffset', label: 'ROD OFFSET',  options: ['-2', '-1', '0', '+1', '+2'], holder: 'NAV' },
      { key: 'damping',   label: 'ROD DAMPING', options: ['LOW', 'MID', 'HIGH'],        holder: 'ENG' },
    ],
    note: 'Rod drive is following a phantom attitude signal. Trim the offset, then set damping.' },

  { id: 'FLUX_IMBALANCE', system: 'REACTOR', name: 'FLUX IMBALANCE',
    sig: { e_busHarmonic: 'H5', e_thermalGradient: 'INWARD' },
    params: [
      { key: 'phaseTrim', label: 'PHASE TRIM',   options: ['0', '1', '2', '3'], holder: 'ANA' },
      { key: 'tap',       label: 'TAP POSITION', options: ['1', '2', '3', '4'], holder: 'ENG' },
    ],
    note: 'Core flux is lopsided. Trim phase against the thermal gradient, then move the tap.' },

  // ---- LIFE SUPPORT --------------------------------------------------------
  { id: 'SCRUBBER_SATURATE', system: 'LIFE', name: 'SCRUBBER SATURATION',
    sig: { e_scrubberLoad: 'HIGH', e_humidity: 'SATURATED' },
    params: [
      { key: 'filterBank', label: 'FILTER BANK', options: ['1', '2', '3', '4'],            holder: 'LIFE' },
      { key: 'ventMode',   label: 'VENT MODE',   options: ['OPEN', 'CYCLE', 'SEAL'],       holder: 'SEC' },
    ],
    note: 'CO₂ beds are spent. Swap the bank and choose a vent mode before pressure climbs.' },

  { id: 'O2_MIX_DRIFT', system: 'LIFE', name: 'O₂ MIX DRIFT',
    sig: { e_o2Trend: 'FALLING', e_crossCorrelation: 'BETA' },
    params: [
      { key: 'mixRatio',   label: 'O₂ MIX RATIO',  options: ['18', '19', '20', '21', '22'], holder: 'LIFE' },
      { key: 'bufferGain', label: 'BUFFER GAIN',   options: ['LOW', 'MID', 'HIGH'],         holder: 'ANA' },
    ],
    note: 'The mix is drifting lean. Dial the ratio, then set buffer gain against the correlation.' },

  { id: 'PRESSURE_LEECH', system: 'LIFE', name: 'PRESSURE LEECH',
    sig: { e_humidity: 'DRY', e_containmentPressure: 'LOW' },
    params: [
      { key: 'sealSegment', label: 'SEAL SEGMENT', options: ['1', '2', '3', '4'],      holder: 'SEC' },
      { key: 'pumpRate',    label: 'PUMP RATE',    options: ['LOW', 'MID', 'HIGH'],    holder: 'LIFE' },
    ],
    note: 'Atmosphere is leaking into containment. Seal the segment, then re-pressurise.' },

  // ---- NAVIGATION ----------------------------------------------------------
  { id: 'GYRO_DECAY', system: 'NAV', name: 'GYRO DECAY',
    sig: { e_gyroPrecession: 'HIGH', e_crossCorrelation: 'GAMMA' },
    params: [
      { key: 'biasTrim', label: 'BIAS TRIM',  options: ['-2', '-1', '0', '+1', '+2'], holder: 'NAV' },
      { key: 'spinUp',   label: 'SPIN-UP',    options: ['SLOW', 'STD', 'FAST'],       holder: 'ENG' },
    ],
    note: 'Reaction wheels are decaying. Trim the bias and choose a spin-up rate. Attitude must be CENTER.' },

  { id: 'VECTOR_SHEAR', system: 'NAV', name: 'VECTOR SHEAR',
    sig: { e_vectorDrift: 'PORT', e_ballastState: 'PARTIAL' },
    params: [
      { key: 'thrustVector', label: 'THRUST VECTOR', options: ['1', '2', '3', '4'],           holder: 'NAV' },
      { key: 'clampRelease', label: 'CLAMP RELEASE', options: ['HOLD', 'PARTIAL', 'FULL'],    holder: 'SEC' },
    ],
    note: 'Thrust and ballast disagree. Set the vector, then release the clamps. Attitude must be CENTER.' },

  { id: 'STARFIX_LOSS', system: 'NAV', name: 'STAR FIX LOSS',
    sig: { e_starFixVariance: 'LOOSE', e_carrierNoise: 'SCATTERED' },
    params: [
      { key: 'fixEpoch',  label: 'FIX EPOCH', options: ['A', 'B', 'C', 'D'],       holder: 'COM' },
      { key: 'aperture',  label: 'APERTURE',  options: ['NARROW', 'STD', 'WIDE'],  holder: 'NAV' },
    ],
    note: 'Celestial reference lost. Re-seed the epoch from COMMS, then widen or narrow the aperture. Attitude must be CENTER.' },

  // ---- COMMUNICATIONS ------------------------------------------------------
  { id: 'CARRIER_COLLAPSE', system: 'COMMS', name: 'CARRIER COLLAPSE',
    sig: { e_carrierNoise: 'SCATTERED', e_signalEntropy: 'HIGH' },
    params: [
      { key: 'gain',       label: 'CARRIER GAIN',  options: ['1', '2', '3', '4'], holder: 'COM' },
      { key: 'filterBand', label: 'FILTER BAND',   options: ['B1', 'B2', 'B3'],   holder: 'ANA' },
    ],
    note: 'The carrier is falling apart. Set gain, then filter against the entropy reading.' },

  { id: 'PHASE_INVERSION', system: 'COMMS', name: 'PHASE INVERSION',
    sig: { e_echoDelay: 'SHORT', e_busHarmonic: 'H7' },
    params: [
      { key: 'phaseFlip',  label: 'PHASE FLIP',   options: ['ON', 'OFF'],  holder: 'ENG' },
      { key: 'syncWindow', label: 'SYNC WINDOW',  options: ['1', '2', '3', '4'], holder: 'COM' },
    ],
    note: 'Everything arrives inverted. Decide the flip from the bus harmonic, then widen the sync window.' },

  { id: 'INTRUSION_ECHO', system: 'COMMS', name: 'INTRUSION ECHO',
    sig: { e_intrusionPattern: 'CYCLIC', e_signalEntropy: 'HIGH' },
    params: [
      { key: 'cipherKey',   label: 'CIPHER KEY',   options: ['K1', 'K2', 'K3', 'K4'], holder: 'SEC' },
      { key: 'repeatGuard', label: 'REPEAT GUARD', options: ['1', '2', '3', '4'],     holder: 'COM' },
    ],
    note: 'Something is replaying our own traffic. Rotate the cipher, then set the repeat guard.' },

  // ---- POWER DISTRIBUTION --------------------------------------------------
  { id: 'BUS_OVERLOAD', system: 'POWER', name: 'BUS OVERLOAD',
    sig: { e_busHarmonic: 'H3', e_containmentPressure: 'HIGH' },
    params: [
      { key: 'breakerOrder', label: 'BREAKER ORDER', options: ['1', '2', '3', '4'],       holder: 'ENG' },
      { key: 'shedLoad',     label: 'SHED LOAD',     options: ['MIN', 'MID', 'MAX'],     holder: 'SEC' },
    ],
    note: 'The main bus is over its limit. Sequence the breakers, then shed load.' },

  { id: 'HARMONIC_LOOP', system: 'POWER', name: 'HARMONIC LOOP',
    sig: { e_busHarmonic: 'H7', e_echoDelay: 'MED' },
    params: [
      { key: 'loopCut',    label: 'LOOP CUT',       options: ['A', 'B', 'C'],  holder: 'COM' },
      { key: 'dampingRes', label: 'DAMPING RESIST', options: ['1', '2', '3', '4'], holder: 'ENG' },
    ],
    note: 'A feedback loop is ringing. Cut the loop at the COMMS node, then add damping resistance.' },

  { id: 'CELL_IMBALANCE', system: 'POWER', name: 'CELL IMBALANCE',
    sig: { e_thermalGradient: 'OUTWARD', e_manifoldVariance: 'WIDE' },
    params: [
      { key: 'balanceTap', label: 'BALANCE TAP', options: ['1', '2', '3', '4'],    holder: 'ENG' },
      { key: 'cellPair',   label: 'CELL PAIR',   options: ['P1', 'P2', 'P3'],      holder: 'ANA' },
    ],
    note: 'Storage cells are fighting each other. Set the balance tap and pick the cell pair.' },

  // ---- SHIELD GRID ---------------------------------------------------------
  { id: 'COIL_DESYNC', system: 'SHIELDS', name: 'COIL DESYNC',
    sig: { e_ballastState: 'FREE', e_busHarmonic: 'H3' },
    params: [
      { key: 'coilPhase',  label: 'COIL PHASE',   options: ['0', '1', '2', '3'], holder: 'SEC' },
      { key: 'syncSource', label: 'SYNC SOURCE',  options: ['A', 'B', 'C'],      holder: 'NAV' },
    ],
    note: 'Emitter coils are out of step. Set the phase, then pick the sync source from NAVIGATION.' },

  { id: 'EMITTER_FOULING', system: 'SHIELDS', name: 'EMITTER FOULING',
    sig: { e_intrusionPattern: 'RANDOM', e_thermalGradient: 'FLAT' },
    params: [
      { key: 'emitterBank', label: 'EMITTER BANK', options: ['1', '2', '3', '4'],         holder: 'SEC' },
      { key: 'purgeCycle',  label: 'PURGE CYCLE',  options: ['SHORT', 'STD', 'LONG'],     holder: 'LIFE' },
    ],
    note: 'Emitter faces are coated. Swap the bank and run a purge cycle sized by environmental.' },

  { id: 'LATTICE_FRACTURE', system: 'SHIELDS', name: 'LATTICE FRACTURE',
    sig: { e_ballastState: 'LOCKED', e_manifoldVariance: 'TIGHT' },
    params: [
      { key: 'latticeNode',  label: 'LATTICE NODE',   options: ['1', '2', '3', '4'],      holder: 'SEC' },
      { key: 'bracePressure', label: 'BRACE PRESSURE', options: ['LOW', 'MID', 'HIGH'],   holder: 'ENG' },
    ],
    note: 'The emitter lattice has cracked. Re-key the node and brace it at the right pressure.' },
];

export const FAULT_BY_ID = Object.fromEntries(FAULT_MODES.map((m) => [m.id, m]));

// -----------------------------------------------------------------------------
// 6. ACTIONS — every console control, with prerequisites, cost and risk.
//    `effect` names a handler in server/actions.js; the numbers come from RULES.
// -----------------------------------------------------------------------------
export const ACTIONS = {
  setGridLoad: {
    id: 'setGridLoad', console: 'ENG', kind: 'select', label: 'GRID LOAD',
    options: ['LOW', 'NOMINAL', 'HIGH'], cooldownMs: 10_000, uses: Infinity,
    purpose: 'Sets station-wide power distribution.',
    effect: 'Sets GRID LOAD. HIGH: reactor bleed ×0.75 and precise secondary telemetry is revealed on LIFE SUPPORT and NAVIGATION, but the carrier band is masked on COMMUNICATIONS and station bleed +0.02/s. LOW: the carrier band is readable again, but precise telemetry is hidden and reactor bleed ×1.25.',
    risk: 'Affects every other crew member\'s console.',
  },
  manifoldFlush: {
    id: 'manifoldFlush', console: 'ENG2', kind: 'button', label: 'MANIFOLD FLUSH',
    cooldownMs: 30_000, uses: 2,
    purpose: 'Slows reactor bleed for 20s.',
    effect: 'Reactor bleed ×0.35 for 20s, but the ENGINEERING repair control is locked for 15s.',
    risk: 'Locks a repair control.',
  },
  scram: {
    id: 'scram', console: 'ENG2', kind: 'button', label: 'EMERGENCY SCRAM', confirm: true,
    cooldownMs: 60_000, uses: 1,
    purpose: 'Force-stabilise one critical system immediately.',
    effect: 'Instantly stabilises a chosen critical system, costs 12 integrity, and disables every ENGINEERING control for 40s.',
    risk: 'MAJOR. −12 integrity and a 40s engineering blackout.',
  },
  setScrubberRate: {
    id: 'setScrubberRate', console: 'LIFE', kind: 'select', label: 'SCRUBBER RATE',
    options: ['LOW', 'NOMINAL', 'HIGH'], cooldownMs: 10_000, uses: Infinity,
    purpose: 'Sets CO₂ scrubber rate.',
    effect: 'HIGH: life-support bleed ×0.5 but reactor coolant headroom drops, shifting the required COOLANT FLOW by +1. LOW: life-support bleed ×1.5 and required COOLANT FLOW shifts −1.',
    risk: 'Changes another system\'s repair target (documented cascade).',
  },
  medPurge: {
    id: 'medPurge', console: 'LIFE2', kind: 'selectPlayer', label: 'CREW PURGE',
    cooldownMs: 25_000, uses: 2,
    purpose: 'Clear a crew member\'s personal anomaly.',
    effect: 'Removes any SIGNAL GHOST or CONTROL SWAP from the chosen crew member.',
    risk: 'None. Limited uses.',
  },
  sealHull: {
    id: 'sealHull', console: 'LIFE2', kind: 'button', label: 'SEAL HULL',
    cooldownMs: 45_000, uses: 1,
    purpose: 'Emergency hull seal.',
    effect: 'Restores 4 integrity, but disables every LIFE SUPPORT control for 20s.',
    risk: 'Locks a repair control.',
  },
  calibrateAttitude: {
    id: 'calibrateAttitude', console: 'NAV', kind: 'select', label: 'ATTITUDE',
    options: ['PORT', 'CENTER', 'STARBOARD'], cooldownMs: 8_000, uses: Infinity,
    purpose: 'Points the sensor array.',
    effect: 'CENTER makes the BAND SIGNATURE readable on COMMUNICATIONS and is a hard prerequisite for committing any NAVIGATION repair. PORT or STARBOARD hides the band and blocks NAVIGATION repairs.',
    risk: 'Blocks a repair and blinds COMMS if left off CENTER.',
  },
  signalLock: {
    id: 'signalLock', console: 'COM', kind: 'select', label: 'SIGNAL LOCK',
    options: ['B1', 'B2', 'B3'], cooldownMs: 15_000, uses: 4,
    purpose: 'Lock onto the carrier band.',
    effect: 'Locking the correct band broadcasts one hidden repair requirement of a chosen diagnosed system to the whole crew, and confirms the band signature. A wrong band simply fails to lock (no integrity cost).',
    risk: 'None, but limited uses and a cooldown.',
  },
  purgeNoise: {
    id: 'purgeNoise', console: 'COM', kind: 'selectPlayer', label: 'PURGE NOISE',
    cooldownMs: 20_000, uses: 2,
    purpose: 'Clear a signal ghost.',
    effect: 'Removes the SIGNAL GHOST from the chosen crew member and restores their true readings.',
    risk: 'None. Limited uses.',
  },
  isolate: {
    id: 'isolate', console: 'SEC', kind: 'selectSystem', label: 'EMERGENCY ISOLATION',
    cooldownMs: 25_000, uses: 2,
    purpose: 'Stop the bleeding from one critical system.',
    effect: 'Suspends that system\'s bleed for 30s, but disables its repair control for the same 30s.',
    risk: 'MAJOR FAILURE (−10 integrity) if the system is not a bleeding critical system.',
  },
  shieldBoost: {
    id: 'shieldBoost', console: 'SEC', kind: 'button', label: 'SHIELD BOOST',
    cooldownMs: 60_000, uses: 1,
    purpose: 'Emergency integrity recovery.',
    effect: 'Restores 8 integrity, but disables COMMUNICATIONS SIGNAL LOCK for 25s.',
    risk: 'Blinds the crew\'s clarification tool.',
  },
  crossCheck: {
    id: 'crossCheck', console: 'ANA', kind: 'crossCheck', label: 'CROSS-CHECK',
    cooldownMs: 6_000, uses: 5,
    purpose: 'Compare two crew readings.',
    effect: 'Compares one reading between two crew members and reports AGREE or DIVERGE. On DIVERGE the ghosted side is identified to SYSTEMS ANALYSIS and the anomaly is resolved for the team.',
    risk: 'None. Limited uses.',
  },
  correlate: {
    id: 'correlate', console: 'ANA', kind: 'selectSystem', label: 'CORRELATE',
    cooldownMs: 10_000, uses: 3,
    purpose: 'Reveal cascade dependencies.',
    effect: 'Reports every active modifier currently affecting a system — including cascade dependencies and repair-value shifts.',
    risk: 'None. Limited uses.',
  },
  traceMapping: {
    id: 'traceMapping', console: 'ANA', kind: 'selectPlayer', label: 'TRACE MAPPING',
    cooldownMs: 12_000, uses: 2,
    purpose: 'Reveal a control remap.',
    effect: 'Reveals the exact control remap currently affecting a crew member, to the whole crew.',
    risk: 'None. Limited uses.',
  },
  diagnose: {
    id: 'diagnose', console: '*', kind: 'diagnose', label: 'COMMIT DIAGNOSIS',
    cooldownMs: null, uses: Infinity,   // resolved from RULES.repair at runtime
    purpose: 'Declare what is wrong with a critical system.',
    effect: 'Correct: the system becomes DIAGNOSED, bleed halves and its repair requirements are revealed to the consoles that hold them. Wrong: −5 integrity, charged once per distinct hypothesis — repeats are rejected as already disproven.',
    risk: '−5 integrity per new wrong hypothesis.',
  },
  repair: {
    id: 'repair', console: '*', kind: 'repair', label: 'COMMIT REPAIR',
    cooldownMs: null, uses: Infinity,   // resolved from RULES.repair at runtime
    purpose: 'Commit the repair for a system you control.',
    effect: 'Correct: the system is STABILISED. Wrong: −5 integrity, charged once per distinct parameter pair; after 2 charged misses the interlock trips for 20s.',
    risk: '−5 integrity per new wrong parameter pair.',
  },
};

// -----------------------------------------------------------------------------
// 7. CASCADE DEPENDENCIES — declared up front, published in the manual, and
//    enforceable/avoidable by the crew. Never silently applied.
// -----------------------------------------------------------------------------
export const CASCADES = [
  { id: 'SCRUBBER_TO_REACTOR', when: 'Scrubber rate is HIGH or LOW',
    text: 'Reactor coolant headroom changes: the required COOLANT FLOW shifts by +1 (HIGH) or −1 (LOW).' },
  { id: 'LIFE_REPAIR_UNDER_HIGH_GRID', system: 'LIFE', condition: 'gridLoad=HIGH',
    text: 'Committing the LIFE SUPPORT repair while GRID LOAD is HIGH spikes NAVIGATION: −6 integrity.' },
  { id: 'REACTOR_REPAIR_UNDER_HIGH_GRID', system: 'REACTOR', condition: 'gridLoad=HIGH',
    text: 'Committing the REACTOR repair while GRID LOAD is HIGH spikes POWER DISTRIBUTION: −6 integrity.' },
  { id: 'SHIELDS_UNDER_BOOST', system: 'SHIELDS', condition: 'shieldBoostActive',
    text: 'The SHIELD GRID repair cannot be committed while a SHIELD BOOST is charging.' },
  { id: 'ATTITUDE_GATE', system: 'NAV', condition: 'attitude!=CENTER',
    text: 'NAVIGATION repairs are blocked unless attitude is CENTER.' },
];

// -----------------------------------------------------------------------------
// 8. ANOMALY TYPES
// -----------------------------------------------------------------------------
export const ANOMALY_TYPES = {
  SIGNAL_GHOST: {
    id: 'SIGNAL_GHOST', name: 'SIGNAL GHOST', accent: '#c084fc',
    summary: 'One crew member\'s reading is corrupted. They are told which reading is unverified; the true value is still recoverable by cross-check, COMMS purge or crew purge.',
    playerFacing: '◈ UNVERIFIED — this reading may be corrupted. Ask SYSTEMS ANALYSIS to cross-check it, or COMMS to purge your noise.',
  },
  CONTROL_SWAP: {
    id: 'CONTROL_SWAP', name: 'CONTROL SWAP', accent: '#f5c451',
    summary: 'Two of a crew member\'s controls fire each other\'s function. The server applies the swap, warns the player, and reports which logical control actually fired so the mapping can be worked out. TRACES and crew purge reveal it outright.',
    playerFacing: '⚠ MAPPING ANOMALY — two of your controls are remapped. The result readout tells you which control actually fired.',
  },
  CASCADE_FAILURE: {
    id: 'CASCADE_FAILURE', name: 'CASCADE FAILURE', accent: '#ff5c5c',
    summary: 'A declared dependency: repairing or adjusting one system changes another. Every dependency is listed in the station manual and can be mitigated first. Cascades never un-stabilise a repaired system.',
    playerFacing: '▲ CASCADE — a dependency fired. Check the manual and CORRELATE before your next commit.',
  },
};

// -----------------------------------------------------------------------------
// 9. AWARDS — only measurable events qualify.
// -----------------------------------------------------------------------------
export const AWARDS = [
  { id: 'fastest',  name: 'FASTEST RESPONDER', metric: 'Lowest median time from a new alert to that player\'s first relevant action.' },
  { id: 'repairs',  name: 'MOST REPAIRS',      metric: 'Repair commits credited to the player.' },
  { id: 'coord',    name: 'BEST COORDINATOR',  metric: 'Actions by the player that changed another player\'s console state.' },
  { id: 'panic',    name: 'BIGGEST PANIC',     metric: 'Harmful or invalid actions charged to the player.' },
  { id: 'mvp',      name: 'STATION MVP',       metric: 'Highest personal contribution score.' },
];

// -----------------------------------------------------------------------------
// 10. PHASES
// -----------------------------------------------------------------------------
export const PHASES = { WAITING_ROOM: 'WAITING_ROOM', BRIEFING: 'BRIEFING', PLAYING: 'PLAYING', RESULTS: 'RESULTS' };
export const VALID_TRANSITIONS = {
  WAITING_ROOM: ['BRIEFING'],
  BRIEFING: ['PLAYING', 'WAITING_ROOM'],
  PLAYING: ['RESULTS'],
  RESULTS: ['WAITING_ROOM'],
};

export const SYSTEM_STATUS = { NOMINAL: 'NOMINAL', FAULTED: 'FAULTED', DIAGNOSED: 'DIAGNOSED', STABILISED: 'STABILISED' };
