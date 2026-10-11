import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PHASES } from '../../../shared/config.js';
import { Countdown, Integrity, SystemsStrip, Alerts, EventFeed, AnomalyStrip, CrewStrip, TacticalMap } from '../components/Station.jsx';
import StationScene from '../components/StationScene.jsx';
import Console from '../components/Console.jsx';
import Manual from '../components/Manual.jsx';
import { SignalMark } from './Landing.jsx';

export default function Game({ view, net, send, toast, onLeave }) {
  const { shared, private: priv } = view;
  const station = shared.station;
  const briefing = shared.phase === PHASES.BRIEFING;
  const uidSeq = useRef(0);

  // The lobby's ready/start buttons sit low on the page; entering the round
  // must reset scroll so the HUD (countdown + integrity) is never parked
  // under the sticky top bar.
  useEffect(() => { window.scrollTo(0, 0); }, [briefing]);

  // Consequence flashes: integrity drops and stabilisations are felt on the
  // whole bridge, not just read in a number.
  const [flash, setFlash] = useState('');
  const prevInt = useRef(null);
  const prevStab = useRef(0);
  const flashTimer = useRef(null);
  useEffect(() => {
    if (!station) return;
    const stab = station.systems.filter((s) => s.status === 'STABILISED').length;
    if (prevInt.current !== null && !briefing) {
      if (station.integrity < prevInt.current - 0.5) pulse('dmg');
      else if (stab > prevStab.current) pulse('heal');
    }
    prevInt.current = station.integrity;
    prevStab.current = stab;
  }, [station?.integrity, briefing]);
  const pulse = (kind) => {
    setFlash(kind);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(''), 800);
  };

  const doAction = useCallback(async (actionId, payload = {}) => {
    const actionUid = `${priv.playerId}-${actionId}-${++uidSeq.current}-${Date.now().toString(36)}`;
    const reply = await send({ type: 'action', actionId, payload, actionUid });
    if (!reply) return null;
    if (reply.ok) {
      if (reply.message) toast(reply.remapped ? `⚠ REMAPPED → ${reply.message}` : reply.message, 'ok');
    } else if (reply.error) {
      toast(reply.remapped ? `⚠ REMAPPED → ${reply.error.message}` : reply.error.message, 'err');
    }
    return reply;
  }, [priv.playerId, send, toast]);

  const leave = () => {
    if (window.confirm('Leave the active round? Your crew loses your console. Cancel to stay.')) onLeave();
  };

  return (
    <div className="game-root">
      <header className="topbar">
        <span className="id">
          <span className="brand"><SignalMark size={18} /> DEAD SIGNAL</span>
          <span className="pill">ROOM {shared.code}</span>
          <span className={`pill phase ${briefing ? '' : 'live'}`}>{briefing ? 'BRIEFING' : 'LIVE'}</span>
        </span>
        <span className="id">
          <span className="conn live"><span className="dot" />{priv.name}</span>
          <button className="btn sm ghost" onClick={leave}>Leave</button>
        </span>
      </header>

      {/* ---- the bridge: living station + HUD ---- */}
      <section className={`bridge ${flash}`} aria-label="Station view">
        <StationScene station={station} integrity={station?.integrity ?? 100} />
        <div className="hud">
          <Countdown station={station} now={() => net.now()} />
          <Integrity value={station?.integrity ?? 100} />
          {!briefing && station && (
            <div className="vitals">
              <span className="bleed">−{station.bleedPerSecond.toFixed(3)}/s</span>
              <span className="chip" data-on={station.controls.gridLoad !== 'NOMINAL'}>GRID {station.controls.gridLoad}</span>
              <span className="chip" data-on={station.controls.scrubberRate !== 'NOMINAL'}>SCRUB {station.controls.scrubberRate}</span>
              <span className="chip" data-on={station.controls.attitude !== 'CENTER'}>ATT {station.controls.attitude}</span>
            </div>
          )}
        </div>
      </section>

      {station && <SystemsStrip station={station} />}
      {!briefing && station && <AnomalyStrip anomalies={station.anomalies} now={() => net.now()} />}

      {!briefing && station?.publicReqs?.length > 0 && (
        <div className="broadcast">
          <span className="lab">BROADCAST</span>
          {station.publicReqs.map((r, i) => (
            <span className="b-chip" key={i}>{r.systemName} {r.label} = {r.value}</span>
          ))}
        </div>
      )}

      {briefing ? (
        <div className="briefing">
          <div className="b-card">
            <p className="eyebrow">Mission briefing</p>
            <h2>{station.systems.length} CRITICAL SYSTEMS FAILING</h2>
            <p className="muted">Compare readings over voice. Stabilise all three before the clock runs out.</p>
            <div style={{ marginTop: '0.9rem' }}><Manual manual={shared.manual} station={station} defaultOpen={false} /></div>
          </div>
        </div>
      ) : (
        <div className="game">
          <div className="split-game">
            <Console priv={priv} shared={shared} doAction={doAction} now={() => net.now()} />
            <aside className="side">
              <TacticalMap station={station} />
              <Manual manual={shared.manual} station={station} defaultOpen={false} />
              <Alerts station={station} now={() => net.now()} />
              <EventFeed events={shared.events} now={() => net.now()} />
              <div className="panel crew-panel">
                <div className="panel-title"><span>Crew</span><span>{shared.roster.filter((p) => p.connected).length}/{shared.roster.length} linked</span></div>
                <CrewStrip roster={shared.roster} />
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
