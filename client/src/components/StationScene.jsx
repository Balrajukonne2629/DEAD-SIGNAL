import React from 'react';
import { SYSTEMS, SYSTEM_STATUS } from '../../../shared/config.js';

/* ---------------------------------------------------------------------------
 * StationScene — the living station.
 *
 * A layered procedural SVG environment. Every visual state below is derived
 * from authoritative shared state (system statuses, controls, anomalies,
 * integrity). Nothing animates "for decoration": flicker means a fault, a
 * stalled circuit means a locked control, a masked wave means GRID LOAD HIGH
 * is hiding the carrier band, and so on.
 * ------------------------------------------------------------------------ */

const STATUS_CLASS = {
  [SYSTEM_STATUS.FAULTED]: 'faulted',
  [SYSTEM_STATUS.DIAGNOSED]: 'diagnosed',
  [SYSTEM_STATUS.STABILISED]: 'stabilised',
  [SYSTEM_STATUS.NOMINAL]: 'nominal',
};

export function statusClassOf(status) {
  return STATUS_CLASS[status] || 'nominal';
}

/* Deterministic pseudo-random starfield (stable across renders). */
const STARS = Array.from({ length: 64 }, (_, i) => {
  const x = ((i * 137.51) % 1000);
  const y = ((i * 89.73 + 31) % 430);
  const r = 0.6 + ((i * 7) % 10) / 9;
  const d = 2.4 + ((i * 13) % 10) / 2.2;
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, r: Math.round(r * 10) / 10, d: Math.round(d * 10) / 10, o: 0.25 + ((i * 5) % 10) / 18 };
});

/* Small geometric glyph per system — reused by pods, rules, results. */
export function SystemGlyph({ id, size = 22, tone = 'currentColor' }) {
  const s = { width: size, height: size };
  const common = { fill: 'none', stroke: tone, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' };
  switch (id) {
    case 'REACTOR':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" {...common} />
          <circle cx="12" cy="12" r="3" fill={tone} stroke="none" />
          <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4" {...common} strokeWidth="1.3" />
        </svg>
      );
    case 'LIFE':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3" {...common} />
          <path d="M7.5 9h9M7.5 12.5h9M7.5 16h6" {...common} strokeWidth="1.4" />
        </svg>
      );
    case 'NAV':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" {...common} />
          <path d="M12 12L18 7" {...common} />
          <circle cx="12" cy="12" r="1.6" fill={tone} stroke="none" />
          <path d="M12 3.5v2.4M12 18.1v2.4M3.5 12h2.4M18.1 12h2.4" {...common} strokeWidth="1.2" />
        </svg>
      );
    case 'COMMS':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <path d="M5 15a9 9 0 0 1 14 0" {...common} transform="rotate(180 12 11)" />
          <path d="M8 13.4a5.4 5.4 0 0 1 8 0" {...common} transform="rotate(180 12 10.4)" strokeWidth="1.4" />
          <circle cx="12" cy="15.5" r="1.8" fill={tone} stroke="none" />
          <path d="M12 17v4" {...common} />
        </svg>
      );
    case 'POWER':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <path d="M13 2.5L6 13.5h5L10 21.5l8-11.5h-5l1-7.5z" {...common} />
        </svg>
      );
    case 'SHIELDS':
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <path d="M12 2.8l7.5 4.2v6.2c0 4.6-3.2 7.4-7.5 8.9-4.3-1.5-7.5-4.3-7.5-8.9V7z" {...common} />
          <path d="M12 7v10M7.8 9.4l8.4 5.2M16.2 9.4l-8.4 5.2" {...common} strokeWidth="1" opacity="0.7" />
        </svg>
      );
    default:
      return null;
  }
}

/* Sparks shown on a faulted module. */
function Sparks({ x, y }) {
  return (
    <g className="sparks" aria-hidden="true">
      <polyline points={`${x - 14},${y - 6} ${x - 8},${y - 2} ${x - 11},${y + 4} ${x - 4},${y + 8}`} />
      <polyline points={`${x + 6},${y - 12} ${x + 10},${y - 5} ${x + 5},${y - 2} ${x + 12},${y + 4}`} />
      <circle cx={x + 2} cy={y - 8} r="1.6" />
    </g>
  );
}

export default function StationScene({ station, integrity = 100, className = '', cinematic = false }) {
  const sys = {};
  for (const s of SYSTEMS) sys[s.id] = SYSTEM_STATUS.NOMINAL;
  if (station) for (const s of station.systems) sys[s.systemId] = s.status;
  const controls = station?.controls || { gridLoad: 'NOMINAL', scrubberRate: 'NOMINAL', attitude: 'CENTER' };
  const anomalies = station?.anomalies || [];
  const ghost = anomalies.find((a) => a.type === 'SIGNAL_GHOST');
  const swap = anomalies.find((a) => a.type === 'CONTROL_SWAP');
  const cascade = anomalies.find((a) => a.type === 'CASCADE_FAILURE');

  const danger = integrity <= 40;
  const warn = integrity <= 65;
  const dead = integrity <= 0;

  const cls = (id) => statusClassOf(sys[id]);

  return (
    <div className={`scene ${danger ? 'danger' : warn ? 'warn' : ''} ${dead ? 'dead' : ''} ${cinematic ? 'cinematic' : ''} ${className}`} aria-hidden="true">
      <svg viewBox="0 0 1000 430" preserveAspectRatio="xMidYMid slice">
        <defs>
          <radialGradient id="sc-nebula" cx="0.72" cy="0.2" r="0.9">
            <stop offset="0" stopColor="#12303a" stopOpacity="0.55" />
            <stop offset="0.5" stopColor="#0b1a22" stopOpacity="0.25" />
            <stop offset="1" stopColor="#05080c" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sc-core-ok" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#b8fff4" />
            <stop offset="0.35" stopColor="#35e0d0" />
            <stop offset="1" stopColor="#0b3b3a" stopOpacity="0.1" />
          </radialGradient>
          <radialGradient id="sc-core-bad" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd9c9" />
            <stop offset="0.35" stopColor="#ff7a45" />
            <stop offset="1" stopColor="#4a120b" stopOpacity="0.1" />
          </radialGradient>
          <radialGradient id="sc-core-warn" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fff3cf" />
            <stop offset="0.35" stopColor="#f5c451" />
            <stop offset="1" stopColor="#4a360b" stopOpacity="0.1" />
          </radialGradient>
          <linearGradient id="sc-hull" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#18242f" />
            <stop offset="1" stopColor="#0a1016" />
          </linearGradient>
        </defs>

        {/* deep space */}
        <rect x="0" y="0" width="1000" height="430" fill="#05080c" />
        <rect x="0" y="0" width="1000" height="430" fill="url(#sc-nebula)" />
        <g className="stars a">
          {STARS.slice(0, 32).map((st, i) => <circle key={i} cx={st.x} cy={st.y} r={st.r} fill="#cfe9ee" opacity={st.o} />)}
        </g>
        <g className="stars b">
          {STARS.slice(32).map((st, i) => <circle key={i} cx={st.x} cy={st.y} r={st.r * 0.8} fill="#8fd8cf" opacity={st.o * 0.8} />)}
        </g>

        {/* shield lattice enclosing the whole station */}
        <g className={`mod ${cls('SHIELDS')}`}>
          <ellipse className="shield-ring" cx="500" cy="215" rx="470" ry="196" />
          <ellipse className="shield-ring inner" cx="500" cy="215" rx="452" ry="182" />
        </g>

        {/* truss spine */}
        <g className="truss">
          <path d="M500 215 L320 110 M500 215 L680 110 M500 215 L205 250 M500 215 L795 250 M500 215 L360 326" />
        </g>

        {/* cascade / dependency energy lines (real state) */}
        {controls.gridLoad === 'HIGH' && (
          <g className="line surge">
            <path d="M500 215 C 570 160, 620 140, 676 112" />
            <circle cx="676" cy="112" r="10" className="halo" />
          </g>
        )}
        {controls.scrubberRate !== 'NOMINAL' && (
          <g className={`line flowline ${controls.scrubberRate === 'HIGH' ? 'hi' : 'lo'}`}>
            <path d="M212 250 C 300 240, 390 228, 470 218" />
          </g>
        )}
        {cascade && (
          <g className="line surge cascade">
            <circle cx="500" cy="215" r="70" />
            <circle cx="500" cy="215" r="96" />
          </g>
        )}

        {/* ---------------- REACTOR CORE ---------------- */}
        <g className={`mod ${cls('REACTOR')}`} data-sys="REACTOR">
          <circle className="halo big" cx="500" cy="215" r="86" />
          <circle className="core" cx="500" cy="215" r="34" fill={sys.REACTOR === SYSTEM_STATUS.FAULTED ? 'url(#sc-core-bad)' : sys.REACTOR === SYSTEM_STATUS.DIAGNOSED ? 'url(#sc-core-warn)' : 'url(#sc-core-ok)'} />
          <circle className="ring r1" cx="500" cy="215" r="50" />
          <circle className="ring r2" cx="500" cy="215" r="62" />
          <path className="vents" d="M500 152v-14M500 292v-14M437 215h-14M577 215h-14" />
          {sys.REACTOR === SYSTEM_STATUS.FAULTED && <Sparks x={500} y={170} />}
          {sys.REACTOR === SYSTEM_STATUS.STABILISED && <circle className="lock-glow" cx="500" cy="215" r="42" />}
        </g>

        {/* ---------------- POWER DISTRIBUTION ---------------- */}
        <g className={`mod ${cls('POWER')}`} data-sys="POWER">
          <rect className="housing" x="278" y="78" width="84" height="64" rx="8" />
          <path className="circuit c1" d="M292 126 h20 v-16 h18 v16 h20" />
          <path className="circuit c2" d="M292 96 h14 v12 h26 v-12 h18" />
          <rect className="node" x="316" y="102" width="10" height="10" />
          {sys.POWER === SYSTEM_STATUS.FAULTED && <Sparks x={320} y={92} />}
        </g>

        {/* ---------------- COMMUNICATIONS ---------------- */}
        <g className={`mod ${cls('COMMS')}`} data-sys="COMMS">
          <path className="dish" d="M660 128 a26 26 0 0 1 40 0 l-6 6 a18 18 0 0 0 -28 0 z" />
          <line className="dish-mast" x1="680" y1="132" x2="680" y2="142" />
          <g className={controls.gridLoad === 'HIGH' ? 'waves masked' : 'waves'}>
            <path d="M664 106 a22 22 0 0 1 32 0" />
            <path d="M656 96 a34 34 0 0 1 48 0" />
            <path d="M648 86 a46 46 0 0 1 64 0" />
          </g>
          {ghost && <g className="ghost-static"><rect x="646" y="82" width="68" height="52" /><text x="680" y="152" className="tag">{ghost.playerName}</text></g>}
          {sys.COMMS === SYSTEM_STATUS.FAULTED && <Sparks x={680} y={120} />}
        </g>

        {/* ---------------- LIFE SUPPORT ---------------- */}
        <g className={`mod ${cls('LIFE')}`} data-sys="LIFE">
          <rect className="housing" x="163" y="218" width="84" height="64" rx="10" />
          <g className="slats">
            <rect x="175" y="230" width="60" height="7" rx="3" />
            <rect x="175" y="244" width="60" height="7" rx="3" />
            <rect x="175" y="258" width="60" height="7" rx="3" />
          </g>
          <g className="airflow">
            <path d="M252 234 h26 M252 248 h34 M252 262 h22" />
          </g>
          <circle className="tank" cx="152" cy="270" r="9" />
          {sys.LIFE === SYSTEM_STATUS.FAULTED && <Sparks x={205} y={230} />}
        </g>

        {/* ---------------- SHIELD GRID emitter ---------------- */}
        <g className={`mod ${cls('SHIELDS')}`} data-sys="SHIELDS">
          <path className="emitter" d="M795 226 l22 12 v24 l-22 12 -22 -12 v-24 z" />
          <path className="emit-arc a1" d="M770 226 a34 34 0 0 1 50 0" />
          <path className="emit-arc a2" d="M762 216 a46 46 0 0 1 66 0" />
          {sys.SHIELDS === SYSTEM_STATUS.FAULTED && <Sparks x={795} y={240} />}
        </g>

        {/* ---------------- NAVIGATION ---------------- */}
        <g className={`mod ${cls('NAV')} ${controls.attitude !== 'CENTER' ? 'offcenter' : ''}`} data-sys="NAV">
          <circle className="chart" cx="360" cy="326" r="34" />
          <g className="sweep"><path d="M360 326 L360 294 A32 32 0 0 1 382 303 Z" /></g>
          <polyline className="traj" points="334,342 348,330 362,334 376,316 388,320" />
          <circle cx="346" cy="316" r="1.4" className="stardot" />
          <circle cx="374" cy="340" r="1.2" className="stardot" />
          {controls.attitude !== 'CENTER' && <path className="lock-arc" d="M330 304 a40 40 0 0 1 60 0" />}
          {sys.NAV === SYSTEM_STATUS.FAULTED && <Sparks x={360} y={306} />}
        </g>

        {/* control swap indicator */}
        {swap && (
          <g className="swapmark">
            <path d="M470 140 h44 m-8 -7 l8 7 -8 7" />
            <path d="M514 158 h-44 m8 -7 l-8 7 8 7" />
            <text x="500" y="130" className="tag">CONTROL SWAP{swap.playerName ? ` · ${swap.playerName}` : ''}</text>
          </g>
        )}

        {/* emergency beacons when integrity is low */}
        {(danger || dead) && (
          <g className="beacons">
            <circle cx="80" cy="60" r="26" />
            <circle cx="920" cy="60" r="26" />
          </g>
        )}
      </svg>

      {/* state wash overlays */}
      <div className="wash" />
      {danger && !dead && <div className="beacon-sweep" />}
      {dead && <div className="blackout" />}
    </div>
  );
}
