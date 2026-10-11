import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Net, loadReconnectHint, saveReconnectHint, loadName, saveName } from './net.js';
import Landing from './pages/Landing.jsx';
import Lobby from './pages/Lobby.jsx';
import Game from './pages/Game.jsx';
import Results from './pages/Results.jsx';
import Toasts from './components/Toasts.jsx';
import VoiceChat from './components/VoiceChat.jsx';
import { PHASES } from '../../shared/config.js';

export default function App() {
  const netRef = useRef(null);
  if (!netRef.current) netRef.current = new Net();
  const net = netRef.current;

  const [view, setView] = useState(null);
  const [session, setSession] = useState(null);   // { playerId, token, roomCode }
  const [status, setStatus] = useState('connecting');
  const [toasts, setToasts] = useState([]);
  const [modal, setModal] = useState(null);       // 'create' | 'join' | null

  const toast = useCallback((message, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5200);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const info = await net.connect();
        if (!alive) return;
        setStatus('live');
        // Offer reconnection if this browser was in a room before.
        const hint = loadReconnectHint();
        if (hint?.code && hint?.token) setSession({ ...hint, pending: true });
      } catch (e) {
        if (alive) { setStatus('down'); toast('Could not reach the station server.', 'err'); }
      }
    })();
    return () => { alive = false; };
  }, [net, toast]);

  useEffect(() => net.onMessage((msg) => {
    if (msg.view) setView(msg.view);
    if (msg.type === 'joined' && msg.ok) {
      const s = { playerId: msg.playerId, token: msg.token, roomCode: msg.roomCode };
      setSession(s);
      saveReconnectHint({ code: msg.roomCode, token: msg.token });
      toast(msg.reconnected ? `Reconnected to room ${msg.roomCode}.` : `Joined room ${msg.roomCode}.`, 'ok');
    }
    if (msg.type === 'joinError') toast(msg.error?.message || 'Could not join that room.', 'err');
    if (msg.type === 'left') { setSession(null); setView(null); saveReconnectHint(null); }
    if (msg.type === 'error') toast(msg.error?.message || 'Server error.', 'err');
  }), [net, toast]);

  // Periodic resync so the derived countdown stays honest.
  useEffect(() => {
    if (!session?.token) return;
    const t = setInterval(() => { net.send({ type: 'sync', token: session.token }).catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, [net, session]);

  const send = useCallback(async (message) => {
    const reply = await net.send({ ...message, token: session?.token });
    if (reply && reply.ok === false && reply.error) toast(reply.error.message, 'err');
    return reply;
  }, [net, session, toast]);

  const createRoom = useCallback(async (name) => {
    saveName(name);
    const reply = await net.send({ type: 'createRoom', name });
    if (reply?.ok) {
      const s = { playerId: reply.playerId, token: reply.token, roomCode: reply.roomCode };
      setSession(s);
      saveReconnectHint({ code: reply.roomCode, token: reply.token });
      setModal(null);
    } else if (reply?.error) toast(reply.error.message, 'err');
    return reply;
  }, [net, toast]);

  const joinRoom = useCallback(async (name, code) => {
    saveName(name);
    const hint = loadReconnectHint();
    const reconnectToken = hint?.code === code?.toUpperCase()?.replace(/[^A-Z0-9]/g, '') ? hint.token : null;
    const reply = await net.send({ type: 'joinRoom', code, name, reconnectToken });
    if (reply?.ok) {
      const s = { playerId: reply.playerId, token: reply.token, roomCode: reply.roomCode };
      setSession(s);
      saveReconnectHint({ code: reply.roomCode, token: reply.token });
      setModal(null);
    } else if (reply?.error) toast(reply.error.message, 'err');
    return reply;
  }, [net, toast]);

  const leave = useCallback(async () => {
    await net.send({ type: 'leave', token: session?.token }).catch(() => {});
    setSession(null);
    setView(null);
    saveReconnectHint(null);
  }, [net, session]);

  const phase = view?.shared?.phase;
  const inRoom = !!session && !session.pending;

  const screen = useMemo(() => {
    if (!inRoom || !view) return <Landing onCreate={() => setModal('create')} onJoin={() => setModal('join')} pendingHint={session?.pending ? session : null} onDismissHint={() => { setSession(null); saveReconnectHint(null); }} />;
    if (phase === PHASES.PLAYING || phase === PHASES.BRIEFING) return <Game view={view} net={net} send={send} toast={toast} onLeave={leave} />;
    if (phase === PHASES.RESULTS) return <Results view={view} net={net} send={send} toast={toast} onLeave={leave} />;
    return <Lobby view={view} send={send} onLeave={leave} />;
  }, [inRoom, view, phase, net, send, leave, session]);

  return (
    <>
      {screen}
      {inRoom && view && <VoiceChat view={view} net={net} send={send} toast={toast} />}
      <Toasts items={toasts} />
      {modal === 'create' && <JoinModal mode="create" onClose={() => setModal(null)} onCreate={createRoom} defaultName={loadName()} />}
      {modal === 'join' && <JoinModal mode="join" onClose={() => setModal(null)} onJoin={joinRoom} defaultName={loadName()} />}
      <span className="conn" style={{ position: 'fixed', right: 8, bottom: 8, opacity: 0.5 }} aria-live="polite">
        <span className={`conn ${status === 'live' ? 'live' : 'down'}`}>{status === 'live' ? `● ${net.transport === 'ws' ? 'LIVE' : 'POLL'}` : '○ OFFLINE'}</span>
      </span>
    </>
  );
}

function JoinModal({ mode, onClose, onCreate, onJoin, defaultName }) {
  const [name, setName] = useState(defaultName || '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setErr('Enter a display name.'); return; }
    if (mode === 'join' && code.trim().length < 4) { setErr('Enter the room code.'); return; }
    setBusy(true); setErr(null);
    const reply = mode === 'create' ? await onCreate(name.trim()) : await onJoin(name.trim(), code.trim());
    setBusy(false);
    if (reply && !reply.ok) setErr(reply.error?.message || 'Something went wrong.');
  };

  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label={mode === 'create' ? 'Create a room' : 'Join a room'}>
      <form className="panel ticked modal" onSubmit={submit}>
        <p className="eyebrow">{mode === 'create' ? 'New station' : 'Dock with a station'}</p>
        <h2>{mode === 'create' ? 'CREATE ROOM' : 'JOIN WITH CODE'}</h2>
        <p className="sub">
          {mode === 'create'
            ? 'You become the host. Share the code so your crew can join from their own devices.'
            : 'Enter the five-character code your host shared. Each player needs their own device.'}
        </p>
        <label className="field">
          <span>Display name</span>
          <input type="text" value={name} maxLength={24} autoFocus
            onChange={(e) => setName(e.target.value)} placeholder="RIPLEY" aria-label="Display name" />
        </label>
        {mode === 'join' && (
          <label className="field">
            <span>Room code</span>
            <input type="text" className="code" value={code} maxLength={8}
              onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXXX" aria-label="Room code" />
          </label>
        )}
        {err && <div className="err" role="alert">{err}</div>}
        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '1.1rem' }}>
          <button className="btn primary block" type="submit" disabled={busy}>
            {busy ? 'CONTACTING…' : mode === 'create' ? 'CREATE ROOM' : 'JOIN ROOM'}
          </button>
          <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
