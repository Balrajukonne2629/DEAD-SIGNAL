import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const rtcConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export default function VoiceChat({ view, net, send, toast }) {
  const me = view?.private;
  const roster = view?.shared?.roster || [];
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [peers, setPeers] = useState({});
  const [expanded, setExpanded] = useState(true);

  const activeRef = useRef(false);
  const streamRef = useRef(null);
  const peersRef = useRef(new Map());
  const joinedAtRef = useRef(0);

  const sendSignal = useCallback((signal, targetId = null) => {
    if (!activeRef.current && signal.kind !== 'voice-leave') return Promise.resolve(null);
    return send({ type: 'voiceSignal', targetId, signal }).catch(() => null);
  }, [send]);

  const publishPeers = useCallback(() => {
    const next = {};
    for (const [id, peer] of peersRef.current) {
      next[id] = { name: peer.name, state: peer.state };
    }
    setPeers(next);
  }, []);

  const closePeer = useCallback((id) => {
    const peer = peersRef.current.get(id);
    if (!peer) return;
    try { peer.pc.close(); } catch {}
    try { peer.audio?.remove(); } catch {}
    peersRef.current.delete(id);
    publishPeers();
  }, [publishPeers]);

  const ensurePeer = useCallback((id, name) => {
    let peer = peersRef.current.get(id);
    if (peer) {
      peer.name = name || peer.name;
      return peer;
    }

    const pc = new RTCPeerConnection(rtcConfig);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    audio.dataset.voicePeer = id;

    peer = { pc, audio, name: name || 'Crew', state: 'dialing', pendingIce: [] };
    peersRef.current.set(id, peer);

    for (const track of streamRef.current?.getAudioTracks?.() || []) pc.addTrack(track, streamRef.current);

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) audio.srcObject = stream;
      if (!audio.isConnected) document.body.appendChild(audio);
      peer.state = 'linked';
      publishPeers();
    };
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal({ kind: 'ice', candidate: event.candidate }, id);
    };
    pc.onconnectionstatechange = () => {
      peer.state = pc.connectionState === 'connected' ? 'linked'
        : pc.connectionState === 'failed' ? 'blocked'
          : pc.connectionState === 'disconnected' ? 'lost'
            : 'dialing';
      publishPeers();
    };

    publishPeers();
    return peer;
  }, [publishPeers, sendSignal]);

  const makeOffer = useCallback(async (id, name) => {
    const peer = ensurePeer(id, name);
    if (peer.pc.signalingState !== 'stable') return;
    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    await sendSignal({ kind: 'offer', description: peer.pc.localDescription, joinedAt: joinedAtRef.current }, id);
  }, [ensurePeer, sendSignal]);

  const flushIce = async (peer) => {
    const queued = peer.pendingIce.splice(0);
    for (const candidate of queued) await peer.pc.addIceCandidate(candidate);
  };

  const handleSignal = useCallback(async (msg) => {
    const from = msg.fromPlayerId;
    if (!from || from === me?.playerId) return;
    const signal = msg.signal || {};

    if (signal.kind === 'voice-leave') {
      closePeer(from);
      return;
    }
    if (!activeRef.current) return;

    try {
      if (signal.kind === 'voice-join') {
        await sendSignal({ kind: 'voice-ready', joinedAt: joinedAtRef.current }, from);
      } else if (signal.kind === 'voice-ready') {
        const remoteJoinedAt = Number(signal.joinedAt || 0);
        const newer = joinedAtRef.current > remoteJoinedAt || (joinedAtRef.current === remoteJoinedAt && me.playerId > from);
        if (newer) await makeOffer(from, msg.fromName);
      } else if (signal.kind === 'offer' && signal.description) {
        const peer = ensurePeer(from, msg.fromName);
        await peer.pc.setRemoteDescription(signal.description);
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await sendSignal({ kind: 'answer', description: peer.pc.localDescription }, from);
      } else if (signal.kind === 'answer' && signal.description) {
        const peer = peersRef.current.get(from);
        if (peer && peer.pc.signalingState !== 'stable') {
          await peer.pc.setRemoteDescription(signal.description);
          await flushIce(peer);
        }
      } else if (signal.kind === 'ice' && signal.candidate) {
        const peer = ensurePeer(from, msg.fromName);
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(signal.candidate);
        else peer.pendingIce.push(signal.candidate);
      }
    } catch (e) {
      console.warn('[voice]', e);
      toast?.('Voice link could not be established with one crew member.', 'err');
    }
  }, [closePeer, ensurePeer, makeOffer, me?.playerId, sendSignal, toast]);

  useEffect(() => net.onMessage((msg) => {
    if (msg.type === 'voiceSignal') handleSignal(msg);
  }), [net, handleSignal]);

  useEffect(() => {
    const connected = new Set(roster.filter((p) => p.connected).map((p) => p.id));
    for (const id of [...peersRef.current.keys()]) {
      if (!connected.has(id)) closePeer(id);
    }
  }, [roster, closePeer]);

  useEffect(() => () => {
    activeRef.current = false;
    try { send({ type: 'voiceSignal', signal: { kind: 'voice-leave' } }); } catch {}
    for (const id of [...peersRef.current.keys()]) closePeer(id);
    for (const track of streamRef.current?.getTracks?.() || []) track.stop();
  }, [closePeer, send]);

  const startVoice = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast?.('This browser does not support in-page voice chat.', 'err');
      return;
    }
    setBusy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      streamRef.current = stream;
      joinedAtRef.current = Date.now();
      activeRef.current = true;
      setActive(true);
      setMuted(false);
      await sendSignal({ kind: 'voice-join', joinedAt: joinedAtRef.current });
      toast?.('Voice channel open.', 'ok');
    } catch {
      toast?.('Microphone permission was blocked or no mic is available.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const stopVoice = async () => {
    activeRef.current = false;
    setActive(false);
    await send({ type: 'voiceSignal', signal: { kind: 'voice-leave' } }).catch(() => {});
    for (const id of [...peersRef.current.keys()]) closePeer(id);
    for (const track of streamRef.current?.getTracks?.() || []) track.stop();
    streamRef.current = null;
    setMuted(false);
  };

  const toggleMute = () => {
    const next = !muted;
    for (const track of streamRef.current?.getAudioTracks?.() || []) track.enabled = !next;
    setMuted(next);
  };

  const voicePeers = useMemo(() => Object.entries(peers), [peers]);
  const linkedCount = voicePeers.filter(([, p]) => p.state === 'linked').length;

  if (!me) return null;

  return (
    <section className={`voice-panel ${active ? 'on' : ''} ${expanded ? 'expanded' : 'collapsed'}`} aria-label="Crew voice chat">
      <div className="voice-head">
        <button className="voice-title" type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
          <span className="voice-dot" />VOICE CHANNEL
        </button>
        <span className="voice-status">{active ? `${linkedCount}/${Math.max(0, roster.filter((p) => p.connected).length - 1)} LINKED` : 'READY'}</span>
      </div>
      {expanded && (active ? (
        <>
          <div className="voice-actions">
            <button className={`btn sm ${muted ? 'danger' : ''}`} type="button" onClick={toggleMute}>{muted ? 'UNMUTE' : 'MUTE'}</button>
            <button className="btn sm ghost" type="button" onClick={stopVoice}>Leave voice</button>
          </div>
          <div className="voice-list">
            <span className={`voice-peer self ${muted ? 'muted' : ''}`}>{me.name} {muted ? 'MUTED' : 'MIC ON'}</span>
            {voicePeers.length === 0 && <span className="voice-peer quiet">Waiting for crew</span>}
            {voicePeers.map(([id, p]) => <span className={`voice-peer ${p.state}`} key={id}>{p.name} {p.state}</span>)}
          </div>
        </>
      ) : (
        <>
          <p className="voice-prompt">Open a private crew channel and coordinate in real time.</p>
          <button className="btn sm primary block" type="button" disabled={busy} onClick={startVoice}>
            {busy ? 'OPENING MIC' : 'JOIN VOICE'}
          </button>
        </>
      ))}
    </section>
  );
}
