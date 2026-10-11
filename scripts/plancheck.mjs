import { generateRoundPlan, assignDuties, consoleReadings, consoleActions } from '../shared/plan.js';
import { FAULT_MODES, READINGS, CONSOLES, RULES } from '../shared/config.js';

let fb = 0;
const sysCounts = {};
let minMatching = 99, maxMatching = 0;
for (let s = 1; s <= 5000; s++) {
  const p = generateRoundPlan(s);
  if (p.fallback) fb++;
  const match = FAULT_MODES.filter(m => Object.entries(m.sig).every(([k,v]) => p.evidence[k] === v));
  minMatching = Math.min(minMatching, match.length); maxMatching = Math.max(maxMatching, match.length);
  if (match.length !== 3) { console.log('BAD seed', s, match.length); process.exit(1); }
  if (!match.every(m => p.faults.some(f => f.modeId === m.id))) { console.log('NON-UNIQUE seed', s); process.exit(1); }
  for (const f of p.faults) {
    const mode = FAULT_MODES.find(m => m.id === f.modeId);
    const sigConsoles = new Set(Object.keys(mode.sig).map(k => READINGS[k].console));
    const paramConsoles = new Set(mode.params.map(pp => pp.holder));
    if (sigConsoles.size !== 2) { console.log('SIG SAME CONSOLE', s, mode.id, [...sigConsoles]); process.exit(1); }
    if (paramConsoles.size !== 2) { console.log('PARAM SAME CONSOLE', s, mode.id, [...paramConsoles]); process.exit(1); }
    if (Object.keys(f.solution).length !== 2) { console.log('BAD SOLUTION', s); process.exit(1); }
    for (const pp of mode.params) {
      if (!pp.options.includes(f.solution[pp.key])) { console.log('SOLUTION OUT OF RANGE', s, mode.id, pp.key); process.exit(1); }
    }
  }
  if (new Set(p.systemIds).size !== 3) { console.log('DUP SYSTEMS', s); process.exit(1); }
  for (const id of p.systemIds) sysCounts[id] = (sysCounts[id]||0)+1;
  if (s === 1) { /* determinism check below */ }
}
// determinism
const a = JSON.stringify(generateRoundPlan(4242)), b = JSON.stringify(generateRoundPlan(4242));
console.log('deterministic:', a === b);
console.log('fallbacks used:', fb, '/5000');
console.log('matching modes per plan: min', minMatching, 'max', maxMatching);
console.log('system frequency:', sysCounts);

// duty coverage: every reading + every action reachable for each room size
for (let n = 2; n <= 8; n++) {
  const pids = Array.from({length:n}, (_,i)=>'p'+i);
  const { playerConsoles, resolved } = assignDuties(pids);
  const seenReadings = new Set(), seenActions = new Set();
  for (const pid of pids) {
    for (const c of playerConsoles[pid]) {
      consoleReadings(c, resolved).forEach(r=>seenReadings.add(r));
      consoleActions(c, resolved).forEach(a=>seenActions.add(a));
    }
  }
  const missingR = Object.keys(READINGS).filter(r=>!seenReadings.has(r));
  const allActions = new Set(Object.values(CONSOLES).flatMap(c=>c.actions));
  const missingA = [...allActions].filter(a=>!seenActions.has(a));
  console.log(`n=${n} readings ${seenReadings.size}/${Object.keys(READINGS).length} missing=[${missingR}] actions missing=[${missingA}]`);
}
