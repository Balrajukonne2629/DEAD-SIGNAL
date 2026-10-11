import React, { useEffect, useState } from 'react';
import StationScene from '../components/StationScene.jsx';
import { SignalMark } from './Landing.jsx';

const REASON = {
  ALL_SYSTEMS_STABILISED: 'All three critical systems were stabilised in time.',
  INTEGRITY_ZERO: 'Station integrity reached zero. The hull gave out.',
  TIME_EXPIRED: 'The clock ran out with systems still failing.',
};

export default function Results({ view, send, toast, onLeave }) {
  const { shared, private: priv } = view;
  const r = shared.result;
  const [busy, setBusy] = useState(false);
  const win = r.outcome === 'VICTORY';

  useEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <div className="game-root">
      <div className="topbar">
        <span className="id">
          <span className="brand"><SignalMark size={18} /> DEAD SIGNAL</span>
          <span className="pill">ROOM {shared.code}</span>
          <span className="pill">ROUND {shared.roundNumber} COMPLETE</span>
        </span>
        <button className="btn sm ghost" onClick={onLeave}>Leave room</button>
      </div>

      <section className={`bridge result-bridge ${win ? 'win' : 'lose'}`}>
        <StationScene station={shared.station} integrity={win ? Math.max(60, shared.station?.integrity ?? 60) : 0} />
        <div className="result-hero">
          <div className={`o ${win ? 'win' : 'lose'}`}>{win ? 'STATION SAVED' : 'STATION LOST'}</div>
          <p className="muted">{REASON[r.endReason] || r.endReason}</p>
          <div className="score-big">{r.score}</div>
          <div className="meta">TEAM SCORE</div>
        </div>
      </section>

      <div className="screen">
        <div className="grid r3">
          <div className="panel">
            <div className="panel-title"><span>Systems</span><span>{r.breakdown.stabilised}/{r.breakdown.total}</span></div>
            <div className="res-sys">
              {r.systems.map((s) => (
                <div className={`rs ${s.status === 'STABILISED' ? 'ok' : 'bad'}`} key={s.systemId}>
                  <span className="nm">{s.name}</span>
                  <span className="st">{s.status === 'STABILISED' ? 'STABILISED' : 'LOST'}</span>
                  <span className="mode">{s.modeName}</span>
                </div>
              ))}
            </div>
            <div className="meta" style={{ padding: '0.6rem 0.9rem' }}>
              integrity {r.breakdown.integrity}/100 · time left {r.breakdown.timeLeft}s · efficiency {r.breakdown.efficiency}%
            </div>
          </div>

          <div className="panel">
            <div className="panel-title"><span>Score breakdown</span><span>as configured</span></div>
            <div className="breakdown">
              {r.breakdown.lines.map((l) => (
                <div className="bd-row" key={l.label}><span className="l">{l.label}</span><span className="v">{l.value}</span></div>
              ))}
              <div className="bd-row total"><span className="l">Total</span><span className="v">{r.score}</span></div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-title"><span>Performance awards</span><span>measured only</span></div>
            {r.awards.length === 0 ? (
              <div style={{ padding: '0.9rem' }} className="tiny muted">
                No crew member met the measurement threshold for any award this round.
              </div>
            ) : (
              <div className="awards">
                {r.awards.map((a) => (
                  <div className="award" key={a.id}>
                    <div className="t">{a.name}</div>
                    <div className="p">{a.playerName}</div>
                    <div className="d">{a.detail}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="split" style={{ marginTop: '1rem' }}>
          <div className="panel">
            <div className="panel-title"><span>What the faults actually were</span><span>revealed</span></div>
            <div className="manual">
              {r.systems.map((s) => (
                <div className="manual-sys" key={s.systemId}>
                  <h4>
                    <span>{s.name}</span>
                    <span style={{ color: s.status === 'STABILISED' ? 'var(--green)' : 'var(--red)' }}>{s.status}</span>
                  </h4>
                  <div className="cand">
                    <div className="cn">{s.modeName}</div>
                    <div className="sig">
                      Correct repair: {Object.entries(s.solution).map(([k, v], i) => (
                        <span key={k}>{i > 0 && ', '}<code>{k} = {v}</code></span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-title"><span>Crew contribution</span><span>from real events</span></div>
            <div className="breakdown">
              {r.crew.slice().sort((a, b) => b.contribution - a.contribution).map((p) => (
                <div className="bd-row" key={p.id}>
                  <span className="l">
                    {p.name}{p.id === priv.playerId && <span className="muted"> (you)</span>}
                    <span className="meta" style={{ display: 'block' }}>
                      {p.repairs} repairs · {p.correctDiagnoses} diagnoses · {p.coordActions} coordinated · {p.harmful + p.invalid} harmful
                    </span>
                  </span>
                  <span className="v">{p.contribution}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.7rem', flexWrap: 'wrap', marginTop: '1.2rem', justifyContent: 'center' }}>
          {priv.isHost ? (
            <button className="btn primary" disabled={busy}
              onClick={async () => { setBusy(true); const res = await send({ type: 'rematch' }); setBusy(false); if (res?.ok) toast('Back to the lobby — new round generated.', 'ok'); }}>
              PLAY AGAIN
            </button>
          ) : (
            <div className="meta" style={{ alignSelf: 'center' }}>Waiting for {shared.hostName} to start the next round…</div>
          )}
          <button className="btn ghost" onClick={onLeave}>Leave room</button>
        </div>
      </div>
    </div>
  );
}
