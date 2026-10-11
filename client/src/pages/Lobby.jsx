import React, { useState } from 'react';
import { SignalMark } from './Landing.jsx';

export default function Lobby({ view, send, onLeave }) {
  const { shared, private: priv } = view;
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const readyCount = shared.roster.filter((p) => p.ready && p.connected).length;
  const canStart = priv.isHost && shared.playerCount >= shared.minPlayers && readyCount >= shared.minPlayers;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shared.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  };

  return (
    <div>
      <div className="topbar">
        <span className="id">
          <span className="brand"><SignalMark size={18} /> DEAD SIGNAL</span>
          <span className="pill">LOBBY</span>
        </span>
        <span className="id">
          <span className="conn live"><span className="dot" />{priv.connected ? 'CONNECTED' : 'RECONNECTING'}</span>
          <button className="btn sm ghost" onClick={onLeave}>Leave room</button>
        </span>
      </div>

      <div className="screen">
        <div className="code-chip" style={{ marginBottom: '1rem' }}>
          <div>
            <div className="meta">Room code</div>
            <div className="code">{shared.code}</div>
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn sm" onClick={copy}>{copied ? '✓ COPIED' : 'COPY CODE'}</button>
          <div className="meta" style={{ textAlign: 'right' }}>
            {shared.playerCount}/{shared.maxPlayers} players<br />
            host: <span style={{ color: 'var(--teal)' }}>{shared.hostName}</span>
          </div>
        </div>

        <div className="lobby-grid">
          <div className="panel ticked">
            <div className="panel-title"><span>Crew manifest</span><span>{readyCount} ready</span></div>
            <div className="roster">
              {shared.roster.map((p) => (
                <div className="slot" key={p.id}>
                  <span className="seat">{String(p.seat + 1).padStart(2, '0')}</span>
                  <span className="who">
                    <span className="nm">{p.name}{p.id === priv.playerId && <span className="muted"> (you)</span>}</span>
                    <span className="cn">{p.consoleNames.join(' · ')}</span>
                  </span>
                  <span style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {p.isHost && <span className="pill host">HOST</span>}
                    {!p.connected && <span className="pill off">OFFLINE</span>}
                    {p.ready && p.connected && <span className="pill ready">READY</span>}
                    {!p.ready && p.connected && <span className="pill">NOT READY</span>}
                  </span>
                </div>
              ))}
              {Array.from({ length: Math.max(0, shared.maxPlayers - shared.playerCount) }).map((_, i) => (
                <div className="slot empty" key={`e${i}`}>
                  <span className="seat">--</span>
                  <span className="who"><span className="nm">Empty seat</span><span className="cn">share the code</span></span>
                  <span className="pill">OPEN</span>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gap: '0.85rem' }}>
            <div className="panel ticked">
              <div className="panel-title"><span>Ready up</span></div>
              <div style={{ padding: '0.9rem', display: 'grid', gap: '0.6rem' }}>
                <p className="tiny muted" style={{ margin: 0 }}>
                  {priv.isHost
                    ? `Start when at least ${shared.minPlayers} players are connected and ready. Everyone gets a private console.`
                    : 'Mark yourself ready. The host starts the round.'}
                </p>
                <button
                  className={`btn block ${priv.ready ? '' : 'primary'}`}
                  disabled={busy}
                  onClick={async () => { setBusy(true); await send({ type: 'ready', ready: !priv.ready }); setBusy(false); }}>
                  {priv.ready ? '✓ READY — click to cancel' : 'MARK READY'}
                </button>
                {priv.isHost && (
                  <button className="btn primary block" disabled={!canStart || busy}
                    onClick={async () => { setBusy(true); await send({ type: 'startRound' }); setBusy(false); }}>
                    {canStart ? 'START ROUND' : `NEED ${shared.minPlayers} READY (${readyCount}/${shared.minPlayers})`}
                  </button>
                )}
                {!priv.isHost && (
                  <div className="meta" style={{ textAlign: 'center' }}>Waiting for {shared.hostName} to start…</div>
                )}
              </div>
            </div>

            <div className="panel ticked">
              <div className="panel-title"><span>Your consoles this round</span></div>
              <div style={{ padding: '0.9rem', display: 'grid', gap: '0.6rem' }}>
                {(priv.consoles || []).map((c) => (
                  <div key={c.id}>
                    <div className="mono" style={{ color: 'var(--teal)', fontSize: '0.8125rem', letterSpacing: '0.12em' }}>{c.name}</div>
                    <div className="tiny muted">{c.blurb}</div>
                  </div>
                ))}
                <p className="tiny muted" style={{ margin: 0 }}>
                  Consoles are reassigned every round based on crew size, so every station is always staffed.
                </p>
              </div>
            </div>

            <div className="panel ticked">
              <div className="panel-title"><span>Reminder</span></div>
              <div style={{ padding: '0.9rem' }} className="tiny muted">
                <p style={{ margin: '0 0 0.5rem' }}>Round: <b style={{ color: 'var(--text)' }}>4 minutes</b>. Stabilise <b style={{ color: 'var(--text)' }}>3 critical systems</b>.</p>
                <p style={{ margin: '0 0 0.5rem' }}>Talk on your own voice app — the game has no chat.</p>
                <p style={{ margin: 0 }}>Nobody can solve a system alone. Say your readings out loud.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
