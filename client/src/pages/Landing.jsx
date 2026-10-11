import React from 'react';
import { GAME_NAME, TAGLINE, VERSION, SYSTEMS, CONSOLES, ANOMALY_TYPES, RULES, AWARDS } from '../../../shared/config.js';
import StationScene, { SystemGlyph } from '../components/StationScene.jsx';

/* A distressed station for the hero — purely presentational. */
const HERO_STATION = {
  systems: [
    { systemId: 'REACTOR', status: 'FAULTED' },
    { systemId: 'LIFE', status: 'DIAGNOSED' },
    { systemId: 'NAV', status: 'STABILISED' },
  ],
  controls: { gridLoad: 'HIGH', scrubberRate: 'NOMINAL', attitude: 'CENTER' },
  anomalies: [{ id: 'hero', type: 'SIGNAL_GHOST', name: 'SIGNAL GHOST', playerName: 'NAV', startedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER }],
};

const CALM_STATION = {
  systems: [{ systemId: 'SHIELDS', status: 'STABILISED' }],
  controls: { gridLoad: 'NOMINAL', scrubberRate: 'NOMINAL', attitude: 'CENTER' },
  anomalies: [],
};

export default function Landing({ onCreate, onJoin, pendingHint, onDismissHint }) {
  return (
    <div className="landing">
      <nav className="nav">
        <span className="brand"><SignalMark size={22} /> {GAME_NAME}</span>
        <span className="nav-links">
          <a href="#how">How to play</a>
          <a href="#rules">Rules</a>
          <a href="#faq">FAQ</a>
          <button className="btn sm primary" onClick={onCreate}>Create room</button>
        </span>
      </nav>

      {pendingHint && (
        <div className="rejoin">
          <span className="mono tiny" style={{ color: 'var(--teal)' }}>You were in room {pendingHint.code}.</span>
          <button className="btn sm" onClick={() => window.location.reload()}>Rejoin</button>
          <button className="btn sm ghost" onClick={onDismissHint}>Dismiss</button>
        </div>
      )}

      {/* ---------------------------------------------------------- A. HERO */}
      <header className="hero" id="top">
        <StationScene station={HERO_STATION} integrity={58} className="hero-scene" cinematic />
        <div className="hero-scrim" aria-hidden="true" />
        <div className="hero-inner">
          <div className="hero-copy">
            <p className="eyebrow">Cooperative chaos · 2–8 players</p>
            <h1>THE STATION<br /><span className="accent">IS LYING.</span></h1>
            <p className="lede">Four minutes to save the station. Your console tells only part of the truth.</p>
            <div className="cta-row">
              <button className="btn primary" onClick={onCreate}>Create room</button>
              <button className="btn" onClick={onJoin}>Join with code</button>
            </div>
            <p className="factline">
              <span><b>2–8</b> players</span>
              <span><b>4-minute</b> rounds</span>
              <span><b>Cooperative</b> chaos</span>
            </p>
          </div>
          <div className="hero-hud" aria-hidden="true">
            <div className="hud-ring">
              <svg viewBox="0 0 120 120"><circle className="track" cx="60" cy="60" r="52" /><circle className="arc" cx="60" cy="60" r="52" strokeDasharray={2 * Math.PI * 52} strokeDashoffset={0} /></svg>
              <span className="t">04:00</span>
              <span className="l">per round</span>
            </div>
            <div className="hud-int">
              <span className="v">100</span>
              <span className="k">integrity at start</span>
            </div>
          </div>
        </div>
      </header>

      {/* --------------------------------------------- B. VISUAL DEMOS */}
      <section className="section demos" id="demos">
        <div className="section-inner">
          <p className="eyebrow">See it in motion</p>
          <h2>The station in three loops</h2>
          <div className="grid c3">
            <div className="demo">
              <div className="stage">
                <div className="mini-lcd a"><span className="k">ENG · COOLANT Δ</span><span className="v">NEG</span></div>
                <div className="mini-lcd b"><span className="k">ANA · ENTROPY</span><span className="v">HIGH</span></div>
                <span className="vs">≠</span>
              </div>
              <p className="cap">Same station, different truths on every screen.</p>
            </div>
            <div className="demo">
              <div className="stage">
                <button className="demo-btn" type="button" tabIndex={-1} aria-hidden="true"><span className="cap">GRID HIGH</span></button>
                <svg className="demo-arrow" viewBox="0 0 60 20" aria-hidden="true"><path d="M2 10h44m-8-6 8 6-8 6" /></svg>
                <div className="mini-meter" aria-hidden="true"><i /></div>
              </div>
              <p className="cap">One player's switch moves another player's needle.</p>
            </div>
            <div className="demo">
              <div className="stage">
                <div className="mini-lcd glitch"><span className="k">COM · BAND</span><span className="v">B?</span></div>
                <svg className="swap-ic" viewBox="0 0 40 24" aria-hidden="true"><path d="M4 7h26m-6-5 6 5-6 5" /><path d="M36 17H10m6-5-6 5 6 5" /></svg>
              </div>
              <p className="cap">Readings corrupt and controls swap — the manual says how.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------- C. HOW TO PLAY */}
      <section className="section" id="how">
        <div className="section-inner">
          <p className="eyebrow">The loop</p>
          <h2>How to play</h2>
          <div className="grid c4">
            <HowCard icon="users" t="Join your crew" d="One host, one code, your own devices." />
            <HowCard icon="console" t="Read your private console" d="Your readings and controls are yours alone." />
            <HowCard icon="voice" t="Communicate and coordinate" d="The answer lives between your screens. Talk." />
            <HowCard icon="wrench" t="Repair three critical systems" d="Diagnose, then commit the right values together." />
          </div>
        </div>
      </section>

      {/* ------------------------------------- D. PRIVATE VS SHARED */}
      <section className="section" id="private">
        <div className="section-inner">
          <p className="eyebrow">Asymmetric information</p>
          <h2>Private console vs shared station</h2>
          <div className="split vs">
            <div className="panel vs-card private">
              <h3><span className="lock-ic" aria-hidden="true">🔒</span> Only you see</h3>
              <div className="lcd-row" aria-hidden="true">
                <span className="mini-lcd tiny"><span className="k">BAND</span><span className="v">B3</span></span>
                <span className="mini-lcd tiny"><span className="k">O₂ TREND</span><span className="v">FALLING</span></span>
                <span className="mini-lcd tiny"><span className="k">DRIFT</span><span className="v">PORT</span></span>
              </div>
              <ul>
                <li>Sensor readings nobody else receives.</li>
                <li>Controls with real consequences elsewhere.</li>
                <li>Clues that only mean something combined.</li>
              </ul>
            </div>
            <div className="panel vs-card shared">
              <h3><span aria-hidden="true">▣</span> Everyone sees</h3>
              <div className="glyph-row" aria-hidden="true">
                {SYSTEMS.map((s) => <span key={s.id} style={{ color: s.accent }}><SystemGlyph id={s.id} size={20} /></span>)}
              </div>
              <ul>
                <li>One authoritative countdown and integrity.</li>
                <li>The three critical systems and their progress.</li>
                <li>Alerts, the shared log, crew connection.</li>
              </ul>
            </div>
          </div>
          <p className="sub" style={{ marginTop: '0.8rem' }}>The server enforces the split — your private data is never sent to another device at all.</p>
        </div>
      </section>

      {/* ------------------------------------------------------ E. RULES */}
      <section className="section" id="rules">
        <div className="section-inner">
          <p className="eyebrow">Full rules</p>
          <h2>Game rules</h2>
          <div className="rules-grid">
            <RuleCard icon="users" k="Players" v="2–8, each on their own device. A ninth is rejected." />
            <RuleCard icon="clock" k="Round duration" v="Four minutes, counted by the server — never your browser." />
            <RuleCard icon="target" k="Objective" v="Stabilise the three critical systems drawn for the round." />
            <RuleCard icon="voice" k="Communication" v="Coordinate on an external voice app. No in-game chat." />
            <RuleCard icon="lock" k="Private information" v="Every console holds different, incomplete information." />
            <RuleCard icon="share" k="Shared state" v="Integrity, timer and repair progress sync for everyone." />
            <RuleCard icon="glitch" k="Anomalies" v="Readings distort, controls swap, repairs cascade — announced and counterable." />
            <RuleCard icon="alert" k="Mistakes" v={`Wrong diagnosis −${RULES.penalty.wrongDiagnosis}, wrong repair −${RULES.penalty.wrongRepair}, failed emergency −${RULES.penalty.failedEmergency}. Repeats are rejected.`} />
            <RuleCard icon="trophy" k="Victory" v="All three systems repaired before time expires, integrity above zero." />
            <RuleCard icon="skull" k="Defeat" v="Integrity zero, or the clock runs out first." />
            <RuleCard icon="dice" k="Replayability" v="Faults, evidence, targets and anomalies regenerate every round." />
            <RuleCard icon="heart" k="Team structure" v="Fully cooperative. No mandatory traitor." />
          </div>

          <h3 className="subhead">Scoring</h3>
          <div className="score-row" aria-label="Scoring">
            <span className="sc"><b>{RULES.score.correctRepair}</b> repair</span>
            <span className="sc"><b>{RULES.score.correctDiagnosis}</b> diagnosis</span>
            <span className="sc"><b>{RULES.score.coordinatedBonus}</b> coordination</span>
            <span className="sc"><b>{RULES.score.anomalyResolved}</b> anomaly solved</span>
            <span className="sc"><b>{RULES.score.timeBonusPerSecond}/s</b> time left</span>
            <span className="sc"><b>{RULES.score.integrityBonusPerPoint}/pt</b> integrity kept</span>
            <span className="sc"><b>{RULES.score.efficiencyBonusMax}</b> efficiency</span>
          </div>

          <h3 className="subhead">Performance awards</h3>
          <div className="awards-row">
            {AWARDS.map((a) => (
              <span className="award-chip" key={a.id} title={a.metric}><MedalIcon id={a.id} />{a.name}</span>
            ))}
          </div>
          <p className="tiny muted" style={{ marginTop: '0.5rem' }}>Awards are measured from real events only — if nobody qualifies, nobody gets one.</p>
        </div>
      </section>

      {/* ---------------------------------- F. WHAT MAKES IT DIFFERENT */}
      <section className="section" id="different">
        <div className="section-inner">
          <p className="eyebrow">Why it hits</p>
          <h2>What makes it different</h2>
          <div className="grid c3">
            <div className="diff"><SystemGlyph id="SHIELDS" size={30} /><h3>The station is the enemy</h3><p>No traitor. The fun is chaos, not suspicion.</p></div>
            <div className="diff"><SystemGlyph id="COMMS" size={30} /><h3>Anomalies with logic</h3><p>Ghosts flag themselves unverified; swaps are traced; cascades are published before they bite.</p></div>
            <div className="diff"><SystemGlyph id="REACTOR" size={30} /><h3>Always solvable</h3><p>A constraint solver guarantees exactly one matching fault per system every round.</p></div>
          </div>
          <h3 className="subhead">The station consoles</h3>
          <div className="console-row">
            {Object.values(CONSOLES).filter((c) => !c.id.endsWith('2')).map((c) => (
              <span className="console-chip" key={c.id} title={c.blurb}><SystemGlyph id={SYSTEMS.find((s) => s.control === c.id)?.id || 'POWER'} size={18} />{c.name}</span>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ G. ROOM JOINING */}
      <section className="section" id="join">
        <div className="section-inner">
          <p className="eyebrow">Getting a crew together</p>
          <h2>Room joining</h2>
          <div className="grid c4">
            <HowCard icon="plus" t="Create a room" d="The server mints a code that survives being read aloud." />
            <HowCard icon="share" t="Share the code" d="Say it over voice or paste it to your group." />
            <HowCard icon="device" t="Join from another device" d="One console per person — that's the point." />
            <HowCard icon="ready" t="Ready up, host starts" d="Two ready players minimum, then a short briefing." />
          </div>
          <div className="cta-row" style={{ marginTop: '1.6rem' }}>
            <button className="btn primary" onClick={onCreate}>Create room</button>
            <button className="btn" onClick={onJoin}>Join with code</button>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- H. FAQ */}
      <section className="section faq" id="faq">
        <div className="section-inner">
          <p className="eyebrow">Questions</p>
          <h2>FAQ</h2>
          <div className="faq-list">
            <Faq q="How many people can play?">Two to eight. At two, each of you staffs several consoles; at eight, every player gets a dedicated station.</Faq>
            <Faq q="Does every player need a separate device?">Yes — your console is private and the server never sends it to anyone else. Sharing a device defeats the premise.</Faq>
            <Faq q="Do we need voice chat?">Some way to talk: Discord, Meet, a phone call, shouting across the room. Communication is the mechanic.</Faq>
            <Faq q="How long does a round last?">Four minutes of play, plus a short briefing and the results screen.</Faq>
            <Faq q="What happens if someone disconnects?">Their seat is kept and marked offline. Reloading rejoins the same seat; if the host drops, host passes to the earliest connected player.</Faq>
            <Faq q="Can we play again?">Yes — the host returns everyone to the lobby and the next round is generated completely fresh.</Faq>
          </div>
        </div>
      </section>

      <footer className="foot">
        <span>{GAME_NAME} — {TAGLINE}</span>
        <span><a href="#rules">Rules</a> · <a href="#faq">FAQ</a> · <a href="#how">How to play</a></span>
        <span>v{VERSION}</span>
      </footer>
    </div>
  );
}

function HowCard({ icon, t, d }) {
  return (
    <div className="how-card">
      <HowIcon id={icon} />
      <h3>{t}</h3>
      <p>{d}</p>
    </div>
  );
}

function RuleCard({ icon, k, v }) {
  return (
    <div className="rule-card">
      <HowIcon id={icon} />
      <div>
        <h3>{k}</h3>
        <p>{v}</p>
      </div>
    </div>
  );
}

function Faq({ q, children }) {
  return (
    <details>
      <summary>{q}</summary>
      <div className="a">{children}</div>
    </details>
  );
}

export function SignalMark({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="11" fill="none" stroke="#35e0d0" strokeWidth="1.6" />
      <circle cx="16" cy="16" r="6" fill="none" stroke="#35e0d0" strokeWidth="1" opacity="0.45" />
      <path d="M16 3v26M3 16h26" stroke="#35e0d0" strokeWidth="0.8" opacity="0.35" />
      <circle cx="16" cy="16" r="3" fill="#ff5c5c" />
    </svg>
  );
}

/* Compact geometric icon set for rules / steps. */
function HowIcon({ id }) {
  const c = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const body = {
    users: <><circle cx="9" cy="9" r="3.4" {...c} /><circle cx="17.5" cy="10.5" r="2.6" {...c} /><path d="M3.5 19c.6-3.4 2.8-5 5.5-5s4.9 1.6 5.5 5M14.5 18.4c.5-2.6 1.7-4 3-4 1.6 0 2.9 1.3 3.4 4" {...c} /></>,
    clock: <><circle cx="12" cy="12" r="8.5" {...c} /><path d="M12 6.5V12l4 2.5" {...c} /></>,
    target: <><circle cx="12" cy="12" r="8.5" {...c} /><circle cx="12" cy="12" r="4.5" {...c} /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></>,
    voice: <><rect x="9" y="3.5" width="6" height="10" rx="3" {...c} /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5v3" {...c} /></>,
    console: <><rect x="3.5" y="5" width="17" height="12" rx="2" {...c} /><path d="M7 9h4M7 12h6" {...c} /><path d="M9 20.5h6" {...c} /></>,
    wrench: <path d="M14.5 6.5a4 4 0 0 0-5.6 4.9L4 16.3V20h3.7l4.9-4.9a4 4 0 0 0 4.9-5.6l-2.8 2.8-2.5-.7-.7-2.5z" {...c} />,
    lock: <><rect x="5.5" y="10.5" width="13" height="9.5" rx="2" {...c} /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" {...c} /></>,
    share: <><circle cx="6.5" cy="12" r="2.6" {...c} /><circle cx="17" cy="6" r="2.6" {...c} /><circle cx="17" cy="18" r="2.6" {...c} /><path d="M8.9 10.8l5.7-3.4M8.9 13.2l5.7 3.4" {...c} /></>,
    glitch: <><path d="M4 8h6l2-3 2 6 2-3h4" {...c} /><path d="M4 15h5l2 3 2-6 2 3h5" {...c} opacity="0.6" /></>,
    alert: <><path d="M12 4l9 16H3z" {...c} /><path d="M12 10v4.5M12 17.5v.5" {...c} /></>,
    trophy: <><path d="M7 4.5h10v5a5 5 0 0 1-10 0z" {...c} /><path d="M7 6H4a3 3 0 0 0 3 4.5M17 6h3a3 3 0 0 1-3 4.5M12 14.5V18M8.5 20h7" {...c} /></>,
    skull: <><path d="M12 3.5a7 7 0 0 0-7 7c0 2.6 1.3 4.4 3 5.6V20h8v-3.9c1.7-1.2 3-3 3-5.6a7 7 0 0 0-7-7z" {...c} /><circle cx="9.5" cy="11" r="1.4" fill="currentColor" /><circle cx="14.5" cy="11" r="1.4" fill="currentColor" /></>,
    dice: <><rect x="4" y="4" width="16" height="16" rx="3" {...c} /><circle cx="9" cy="9" r="1.3" fill="currentColor" /><circle cx="15" cy="15" r="1.3" fill="currentColor" /><circle cx="15" cy="9" r="1.3" fill="currentColor" /><circle cx="9" cy="15" r="1.3" fill="currentColor" /></>,
    heart: <path d="M12 20s-7.5-4.7-7.5-10A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 3c0 5.3-7.5 10-7.5 10z" {...c} />,
    plus: <><rect x="4" y="4" width="16" height="16" rx="3" {...c} /><path d="M12 8.5v7M8.5 12h7" {...c} /></>,
    device: <><rect x="7" y="3.5" width="10" height="17" rx="2" {...c} /><path d="M10.5 18h3" {...c} /></>,
    ready: <><circle cx="12" cy="12" r="8.5" {...c} /><path d="M8 12.5l2.8 2.8L16.5 9" {...c} /></>,
  }[id] || <circle cx="12" cy="12" r="8" {...c} />;
  return <svg className="hic" viewBox="0 0 24 24" aria-hidden="true">{body}</svg>;
}

function MedalIcon({ id }) {
  const map = { fastest: 'clock', repairs: 'wrench', coord: 'share', panic: 'alert', mvp: 'trophy' };
  return <HowIcon id={map[id] || 'trophy'} />;
}
