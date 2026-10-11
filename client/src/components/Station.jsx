import React, { useEffect, useState } from 'react';
import { SYSTEM_STATUS, SYSTEM_BY_ID } from '../../../shared/config.js';
import { SystemGlyph, statusClassOf } from './StationScene.jsx';
import { ConsoleIcon } from './Icons.jsx';

const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The countdown is derived from the server's end timestamp plus a measured
 * clock offset. It is never decremented locally, so every device agrees.
 * Rendered as an urgency ring around the digits.
 */
export function Countdown({ station, now }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  if (!station?.startedAt) {
    return (
      <div className="countdown" aria-label="Countdown">
        <svg viewBox="0 0 120 120" className="ring">
          <circle className="track" cx="60" cy="60" r="52" />
          <circle className="arc" cx="60" cy="60" r="52" style={{ strokeDashoffset: 0 }} />
        </svg>
        <div className="t">--:--</div>
        <div className="l">Standby</div>
      </div>
    );
  }
  const remaining = Math.max(0, station.endsAt - now());
  const ratio = Math.max(0, Math.min(1, remaining / station.durationMs));
  const C = 2 * Math.PI * 52;
  const cls = ratio <= 0.1 ? 'crit' : ratio <= 0.3 ? 'warn' : '';
  return (
    <div className={`countdown ${cls}`} aria-label="Time remaining">
      <svg viewBox="0 0 120 120" className="ring">
        <circle className="track" cx="60" cy="60" r="52" />
        <circle className="arc" cx="60" cy="60" r="52"
          strokeDasharray={C} strokeDashoffset={C * (1 - ratio)} />
      </svg>
      <div className="t">{fmt(remaining)}</div>
      <div className="l">{remaining <= 0 ? 'Time expired' : 'remaining'}</div>
    </div>
  );
}

/** Hull integrity as a segmented gauge with the numeric readout the tests use. */
export function Integrity({ value }) {
  const v = Math.max(0, Math.round(value));
  const cls = v <= 25 ? 'crit' : v <= 55 ? 'warn' : '';
  const ticks = 20;
  const lit = Math.round((v / 100) * ticks);
  return (
    <div className={`integrity ${cls}`} aria-label={`Station integrity ${v} of 100`}>
      <div className="row">
        <span className="v">{v}</span>
        <span className="k">HULL INTEGRITY</span>
      </div>
      <div className="segs" aria-hidden="true">
        {Array.from({ length: ticks }, (_, i) => (
          <i key={i} className={i < lit ? 'on' : ''} />
        ))}
      </div>
    </div>
  );
}

/**
 * The three critical systems as instrument pods. This is the ONLY emitter of
 * `.sys .nm` during play (the station scene uses `.mod`, never `.sys`).
 */
export function SystemsStrip({ station }) {
  if (!station) return null;
  return (
    <div className="sysstrip" role="list" aria-label="Critical systems">
      {station.systems.map((s) => (
        <div className={`sys ${statusClassOf(s.status)}`} key={s.systemId} role="listitem">
          <span className="glyph" style={{ color: s.accent }}><SystemGlyph id={s.systemId} size={26} /></span>
          <span className="body">
            <span className="nm">{s.name}</span>
            <span className="st">
              {s.status === SYSTEM_STATUS.FAULTED ? 'FAULT' : s.status === SYSTEM_STATUS.DIAGNOSED ? 'DIAGNOSED' : 'STABILISED'}
            </span>
          </span>
          <span className="dial" aria-hidden="true">
            <svg viewBox="0 0 44 44">
              <circle className="track" cx="22" cy="22" r="17" />
              <circle className="arc" cx="22" cy="22" r="17"
                strokeDasharray={2 * Math.PI * 17}
                strokeDashoffset={2 * Math.PI * 17 * (1 - s.progress / 100)} />
            </svg>
          </span>
          <span className="pg"><i style={{ width: `${s.progress}%` }} /></span>
          {s.interlockUntil > 0 && s.status !== SYSTEM_STATUS.STABILISED && <span className="flag bad">INTERLOCK</span>}
          {s.isolateUntil > 0 && <span className="flag">ISOLATED</span>}
          {(s.disprovenModes.length > 0 || s.modeName) && s.status !== SYSTEM_STATUS.STABILISED && (
            <span className="meta">{s.modeName ? 'diagnosed' : `${s.disprovenModes.length} ruled out`}</span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Alerts as a lamp matrix: one lamp per critical system (colour = freshest
 * severity), an anomaly lamp, and a single-line ticker for the newest event.
 * The full history lives in the station log drawer.
 */
export function Alerts({ station, now }) {
  if (!station) return null;
  const items = [...(station.alerts || [])].reverse();
  const fresh = (a) => a && now() - a.at < 12_000;
  return (
    <div className="panel alerts">
      <div className="panel-title"><span>Alerts</span><span>{items.length}</span></div>
      <div className="lamprow" role="status" aria-label="Station alert lamps">
        {station.systems.map((s) => {
          const rel = items.find((a) => a.systemId === s.systemId);
          const lvl = fresh(rel) ? rel.level : null;
          return (
            <span key={s.systemId} className={`lamp ${lvl || ''} ${s.status === SYSTEM_STATUS.FAULTED ? 'fault' : ''} ${s.status === SYSTEM_STATUS.STABILISED ? 'ok' : ''}`}
              style={{ '--acc': s.accent }} title={`${s.name}: ${rel?.text || 'no recent alerts'}`}>
              <i aria-hidden="true" /><b>{SYSTEM_BY_ID[s.systemId]?.short || s.systemId}</b>
            </span>
          );
        })}
        <span className={`lamp ${station.anomalies?.length ? 'anom' : ''}`} title={station.anomalies?.length ? 'Anomaly active' : 'No anomalies'}>
          <i aria-hidden="true" /><b>ANM</b>
        </span>
      </div>
      {items[0] && (
        <div className={`ev ${items[0].level} ticker`}>
          <span className="tx">{items[0].text}</span>
        </div>
      )}
    </div>
  );
}

export function EventFeed({ events, now }) {
  const items = [...(events || [])].reverse();
  return (
    <div className="panel log">
      <div className="panel-title"><span>Station log</span><span>shared</span></div>
      <div className="feed">
        {items.map((e) => (
          <div className={`ev ${e.level}`} key={e.id}>
            <span className="ts">{new Date(e.at).toLocaleTimeString([], { hour12: false }).slice(3)}</span>
            <span className="tx">{e.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AnomalyStrip({ anomalies, now }) {
  if (!anomalies?.length) return null;
  return (
    <div className="anomaly-row">
      {anomalies.map((a) => (
        <div className="anomaly-banner" key={a.id} style={{ '--acc': a.accent }}>
          <span className="glyph" aria-hidden="true">▲</span>
          <span className="t">{a.name}{a.playerName ? ` · ${a.playerName}` : ''}</span>
          <span className="ttl">{Math.max(0, Math.ceil((a.expiresAt - now()) / 1000))}s</span>
        </div>
      ))}
    </div>
  );
}

export function CrewStrip({ roster }) {
  return (
    <div className="crew">
      {roster.map((p) => (
        <span className={`crew-chip ${p.connected ? '' : 'off'}`} key={p.id}
          title={p.consoleNames.join(', ')} aria-label={`${p.name}, ${p.consoleNames.join(', ')}`}>
          <span className="dot" aria-hidden="true" />
          {p.name}
          <span className="c-icons" aria-hidden="true">
            {p.consoles.slice(0, 4).map((cid) => <ConsoleIcon key={cid} id={cid} size={12} />)}
          </span>
        </span>
      ))}
    </div>
  );
}

export function TacticalMap({ station }) {
  if (!station) return null;
  const positions = [
    { x: 20, y: 58 },
    { x: 50, y: 24 },
    { x: 80, y: 58 },
  ];
  const radius = 11;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="panel tactical-map">
      <div className="panel-title"><span>Station topology</span><span>live telemetry</span></div>
      <div className="tactical-canvas">
        <svg viewBox="0 0 100 82" role="img" aria-label="Live station topology">
          <defs>
            <linearGradient id="map-flow" x1="0" x2="1">
              <stop offset="0" stopColor="#35e0d0" stopOpacity=".15" />
              <stop offset=".5" stopColor="#6fd7e8" />
              <stop offset="1" stopColor="#35e0d0" stopOpacity=".15" />
            </linearGradient>
          </defs>
          <path className="map-link" d="M20 58 L50 24 L80 58 Z" />
          <path className="map-link flow" d="M20 58 L50 24 L80 58" />
          <circle className="map-core" cx="50" cy="43" r="16" />
          <circle className="map-core inner" cx="50" cy="43" r="10" />
          <text x="50" y="44.5" textAnchor="middle">CORE</text>
          {station.systems.map((system, index) => {
            const p = positions[index] || positions[0];
            const status = statusClassOf(system.status);
            const offset = circumference * (1 - system.progress / 100);
            return (
              <g className={`map-node ${status}`} key={system.systemId} transform={`translate(${p.x} ${p.y})`}>
                <circle className="map-node-halo" r="15" />
                <circle className="map-node-track" r={radius} />
                <circle className="map-node-progress" r={radius} strokeDasharray={circumference} strokeDashoffset={offset} />
                <text className="map-glyph" x="0" y="1.5" textAnchor="middle">{system.name.slice(0, 1)}</text>
                <text className="map-label" x="0" y="22" textAnchor="middle">{system.name}</text>
              </g>
            );
          })}
          {station.anomalies?.length > 0 && <circle className="map-alert" cx="50" cy="43" r="19" />}
        </svg>
      </div>
      <div className="map-legend">
        <span><i className="legend-dot nominal" /> nominal</span>
        <span><i className="legend-dot warning" /> attention</span>
        <span><i className="legend-dot danger" /> fault</span>
      </div>
    </div>
  );
}
