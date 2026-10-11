import React, { useMemo, useState } from 'react';
import { CONSOLES, READINGS, PRECISION_READINGS, ACTIONS, SYSTEM_BY_ID } from '../../../shared/config.js';
import { SystemGlyph } from './StationScene.jsx';

/**
 * Which readings a set of consoles can see. Derived only from PUBLIC data
 * (the roster says who holds which console; the console definitions are in
 * the manual), so SYSTEMS ANALYSIS can name a reading to cross-check without
 * ever being sent another player's private values.
 */
export function readingsForConsoles(consoles, gridLoad) {
  const out = [];
  for (const c of consoles) {
    for (const [key, def] of Object.entries(READINGS)) {
      if (def.console === c) out.push({ key, label: def.label });
    }
  }
  if (gridLoad === 'HIGH') {
    for (const def of Object.values(PRECISION_READINGS)) {
      if (consoles.includes(def.console)) out.push({ key: def.key, label: def.label });
    }
  }
  return out;
}

export default function Console({ priv, shared, doAction, now }) {
  const [tab, setTab] = useState(0);
  const consoles = priv.consoles || [];
  const active = consoles[Math.min(tab, consoles.length - 1)];
  const roster = shared.roster || [];

  // Group readings by the active console when that yields something; for merged
  // seats (2–6 players) fall back to everything the server sent us.
  const byConsole = (priv.readings || []).filter((r) =>
    r.kind === 'requirement' || READINGS[r.key]?.console === active?.id || PRECISION_READINGS[r.key]?.console === active?.id);
  const visible = byConsole.length ? byConsole : (priv.readings || []);

  const groups = useMemo(() => {
    const map = new Map();
    for (const a of priv.actions || []) {
      const owner = CONSOLES[ACTIONS[a.id]?.console]?.name || 'Station';
      if (!map.has(owner)) map.set(owner, []);
      map.get(owner).push(a);
    }
    return [...map.entries()];
  }, [priv.actions]);

  return (
    <div className="console-panel">
      <div className="console-head">
        <span className="who">
          <span className="led" aria-hidden="true" />
          PRIVATE CONSOLE · {priv.name}
        </span>
        {consoles.length > 1 && (
          <div className="tabs" role="tablist" aria-label="Your consoles">
            {consoles.map((c, i) => (
              <button className="tab" key={c.id} role="tab" aria-selected={i === tab} onClick={() => setTab(i)}>
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <RolePanel priv={priv} shared={shared} />

      {(priv.anomalies || []).map((a) => (
        <div className="anomaly-banner personal" key={a.type} style={{ '--acc': a.accent }}>
          <span className="glyph" aria-hidden="true">◈</span>
          <span className="body">
            <span className="t">{a.name}</span>
            <span className="d">{a.message}</span>
            {a.revealed && a.a && <span className="swap-flag">TRACED: {ACTIONS[a.a]?.label} ⟷ {ACTIONS[a.b]?.label}</span>}
            <span className="ttl">{Math.max(0, Math.ceil((a.expiresAt - now()) / 1000))}s</span>
          </span>
        </div>
      ))}

      <div className="console-grid">
        <section>
          <div className="grp"><span className="t">Your readings</span><span className="n">{visible.length}</span></div>
          <div className="readings">
            {visible.length === 0 && <div className="tiny muted">No readings on this console.</div>}
            {visible.map((r) => <ReadingTile key={r.key} r={r} reqOptions={(priv.requirements || []).find((q) => q.label === r.label)?.options} />)}
          </div>

          {(priv.requirements || []).length > 0 && (
            <>
              <div className="grp" style={{ marginTop: '0.8rem' }}><span className="t">Repair values you hold</span><span className="n">{priv.requirements.length}</span></div>
              <div className="readings">
                {priv.requirements.map((q) => (
                  <div className="reading req" key={`${q.systemId}:${q.paramKey}`}>
                    <div className="k">{q.systemName} · {q.label}</div>
                    <div className="v">{q.value}</div>
                    {q.options?.length > 1 && (
                      <div className="meter" aria-hidden="true">
                        {q.options.map((o) => <i key={o} className={o === q.value ? 'on req' : ''} />)}
                      </div>
                    )}
                    <div className="kindchip">relay to {CONSOLES[SYSTEM_BY_ID[q.systemId]?.control]?.name || 'control'}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        <section>
          <div className="grp"><span className="t">Your controls</span><span className="n">{(priv.actions || []).length}</span></div>
          <div className="actions">
            {groups.map(([owner, acts]) => (
              <div key={owner}>
                {groups.length > 1 && <div className="grp"><span className="t owner">{owner}</span></div>}
                <div className="actions">
                  {acts.map((a) => (
                    <ActionCard key={a.id} action={a} priv={priv} shared={shared} doAction={doAction} now={now} roster={roster} />
                  ))}
                </div>
              </div>
            ))}
            {(priv.actions || []).length === 0 && <div className="tiny muted">No controls on this console.</div>}
          </div>
        </section>

        <section className="span2">
          <DiagnosePanel priv={priv} shared={shared} doAction={doAction} now={now} />
          <RepairPanel priv={priv} shared={shared} doAction={doAction} now={now} />
        </section>
      </div>

      <div>
        <div className="grp"><span className="t">Your console log</span></div>
        <div className="feed short">
          {(priv.events || []).slice().reverse().map((e) => (
            <div className={`ev ${e.level}`} key={e.id}>
              <span className="ts">{new Date(e.at).toLocaleTimeString([], { hour12: false }).slice(3)}</span>
              <span className="tx">{e.text}</span>
            </div>
          ))}
          {(priv.events || []).length === 0 && <div className="tiny muted">Nothing yet.</div>}
        </div>
      </div>
    </div>
  );
}

/* A reading rendered as a backlit instrument: big value + lit segment meter. */
function ReadingTile({ r, reqOptions }) {
  const options = READINGS[r.key]?.options || reqOptions || null;
  const numeric = typeof r.value === 'number' || (typeof r.value === 'string' && /^-?\d+(\.\d+)?$/.test(r.value));
  const masked = r.gated;
  const idx = options ? options.indexOf(String(r.value)) : -1;
  return (
    <div className={`reading ${r.kind === 'requirement' ? 'req' : ''} ${r.unverified ? 'unverified' : ''} ${masked ? 'gated' : ''}`}>
      <div className="k">{r.label}</div>
      <div className="v">{masked ? (r.value === 'MASKED' ? 'MASKED' : 'NO FIX') : String(r.value)}</div>
      {options && !masked && (
        <div className="meter" aria-hidden="true">
          {options.map((o, i) => <i key={o} className={i === idx ? `on ${r.kind === 'requirement' ? 'req' : ''}` : ''} title={o} />)}
        </div>
      )}
      {numeric && !masked && <div className="meter num" aria-hidden="true"><i className="on" style={{ width: '70%' }} /></div>}
      <div className="kindchip">
        {r.unverified ? '◈ unverified' : r.kind === 'requirement' ? 'required' : masked ? (r.value === 'MASKED' ? 'grid too high' : 'att off-centre') : 'evidence'}
      </div>
    </div>
  );
}

/** At-a-glance answer to "why do I matter this round?" — as chips, not prose. */
function RolePanel({ priv, shared }) {
  const rep = (priv.repairSystems || []);
  const reqs = priv.requirements || [];
  const sigKeys = new Set();
  for (const sys of shared.manual?.systems || []) for (const c of sys.candidates) for (const s of c.signature) sigKeys.add(s.readingKey);
  const mine = (priv.readings || []).filter((r) => r.kind === 'evidence' && sigKeys.has(r.key));
  if (!rep.length && !reqs.length && !mine.length) return null;
  return (
    <div className="role">
      {rep.length > 0 && (
        <div className="r-item fix">
          <span className="k">YOU REPAIR</span>
          <span className="chips">
            {rep.map((s) => (
              <span className="syschip" key={s.systemId} style={{ color: SYSTEM_BY_ID[s.systemId]?.accent }}>
                <SystemGlyph id={s.systemId} size={13} />{SYSTEM_BY_ID[s.systemId]?.short || s.systemName}
              </span>
            ))}
          </span>
        </div>
      )}
      {reqs.length > 0 && (
        <div className="r-item hold">
          <span className="k">YOU HOLD</span>
          <span className="chips">
            {reqs.map((q) => (
              <span className="lcdchip req" key={`${q.systemId}:${q.paramKey}`}
                title={`relay to ${CONSOLES[SYSTEM_BY_ID[q.systemId]?.control]?.name || 'control'}`}>
                {q.label}<b>{q.value}</b>
              </span>
            ))}
          </span>
        </div>
      )}
      {mine.length > 0 && (
        <div className="r-item see">
          <span className="k">ONLY YOU REPORT</span>
          <span className="chips">
            {mine.map((r) => (
              <span className="lcdchip" key={r.key}>{r.label}<b>{r.gated ? '—' : r.value}</b></span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/* Select controls whose position mirrors authoritative station state, so the
   lever always shows the truth — and visibly moves when ANOTHER player
   changes the shared control. */
const LIVE_VALUE = { setGridLoad: 'gridLoad', setScrubberRate: 'scrubberRate', calibrateAttitude: 'attitude' };

function ActionCard({ action: a, priv, shared, doAction, now, roster }) {
  const live = LIVE_VALUE[a.id] ? shared.station?.controls?.[LIVE_VALUE[a.id]] : null;
  const [value, setValue] = useState(live && a.options?.includes(live) ? live : a.options?.[0] || '');
  React.useEffect(() => {
    if (live && a.options?.includes(live)) setValue(live);
  }, [live]);
  const [target, setTarget] = useState('');
  const [reading, setReading] = useState('');
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);

  const cdLeft = Math.max(0, Math.ceil((a.cooldownUntil - now()) / 1000));
  const lockLeft = Math.max(0, Math.ceil((a.lockedUntil - now()) / 1000));
  const disLeft = Math.max(0, Math.ceil((a.disabledUntil - now()) / 1000));
  const blocked = cdLeft > 0 || lockLeft > 0 || disLeft > 0 || busy;

  const others = roster.filter((p) => p.id !== priv.playerId);
  const targetPlayer = roster.find((p) => p.id === target);
  const targetReadings = targetPlayer ? readingsForConsoles(targetPlayer.consoles, shared.station?.controls?.gridLoad) : [];

  const run = async (payload) => {
    setBusy(true);
    const reply = await doAction(a.id, payload);
    setBusy(false);
    return reply;
  };

  let control = null;
  if (a.kind === 'select') {
    control = (
      <div className="lever" role="group" aria-label={a.label} style={{ '--n': a.options.length, '--i': Math.max(0, a.options.indexOf(value)) }}>
        {a.options.map((o) => (
          <button key={o} className="pos" aria-pressed={value === o} disabled={blocked}
            onClick={async () => { setValue(o); const r = await run({ value: o }); if (r && !r.ok) setValue(live && a.options.includes(live) ? live : o); }}>{o}</button>
        ))}
        <span className="knob" aria-hidden="true" />
      </div>
    );
  } else if (a.kind === 'button') {
    control = a.confirm ? (
      <button className={`ind danger ${armed ? 'armed' : ''}`} disabled={blocked && !armed}
        onClick={() => {
          if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
          setArmed(false); run({});
        }}>
        <span className="cap">{armed ? 'CONFIRM?' : a.label}</span>
        <span className="led" aria-hidden="true" />
      </button>
    ) : (
      <button className="ind" disabled={blocked} onClick={() => run({})}>
        <span className="cap">{a.label}</span>
        <span className="led" aria-hidden="true" />
      </button>
    );
  } else if (a.kind === 'selectPlayer') {
    control = (
      <span className="ctl patch">
        <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={blocked} aria-label={`${a.label} target`}>
          <option value="">Choose crew…</option>
          {others.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.consoleNames.join(' / ')}</option>)}
        </select>
        <button className="fire" disabled={blocked || !target} onClick={() => run({ playerId: target })}>{a.label}</button>
      </span>
    );
  } else if (a.kind === 'selectSystem') {
    control = (
      <span className="ctl patch">
        <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={blocked} aria-label={`${a.label} target`}>
          <option value="">Choose system…</option>
          {(shared.station?.systems || []).map((s) => <option key={s.systemId} value={s.systemId}>{s.name}</option>)}
        </select>
        <button className="fire" disabled={blocked || !target} onClick={() => run({ systemId: target })}>{a.label}</button>
      </span>
    );
  } else if (a.kind === 'crossCheck') {
    control = (
      <span className="ctl patch col">
        <select value={target} onChange={(e) => { setTarget(e.target.value); setReading(''); }} disabled={blocked} aria-label="Crew member">
          <option value="">Choose crew member…</option>
          {others.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.consoleNames.join(' / ')}</option>)}
        </select>
        <select value={reading} onChange={(e) => setReading(e.target.value)} disabled={blocked || !target} aria-label="Reading">
          <option value="">Choose reading to verify…</option>
          {targetReadings.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <button className="fire" disabled={blocked || !target || !reading} onClick={() => run({ playerId: target, readingKey: reading })}>{a.label}</button>
      </span>
    );
  }

  const statusText = disLeft > 0 ? `DARK ${disLeft}s` : lockLeft > 0 ? `LOCKED ${lockLeft}s` : cdLeft > 0 ? `RECHARGING ${cdLeft}s` : a.usesLeft !== null && a.usesLeft !== Infinity ? `${a.usesLeft} USES` : 'READY';

  return (
    <div className={`action ${blocked ? 'locked' : ''}`}>
      <div className="hd">
        <span className="nm">{a.label}</span>
        <span className={`lamp-meta ${blocked ? 'bad' : 'good'}`}>{statusText}</span>
      </div>
      {a.usesLeft !== null && a.usesLeft !== Infinity && a.usesLeft <= 5 && (
        <div className="pips" aria-label={`${a.usesLeft} uses left`}>
          {Array.from({ length: Math.max(a.usesLeft, 0) }, (_, i) => <i key={i} />)}
        </div>
      )}
      {a.remappedWith && (
        <div className="swap-flag">⚠ MAPPING ANOMALY{a.swapRevealed ? ` — fires ${ACTIONS[a.remappedWith]?.label || a.remappedWith}` : ' — fires something else'}</div>
      )}
      <div className="ctl">{control}</div>
      <details className="spec">
        <summary>spec</summary>
        <div className="spec-body">
          <div>{a.effect}</div>
          {a.risk && <div className="risk">RISK · {a.risk}</div>}
        </div>
      </details>
    </div>
  );
}

function DiagnosePanel({ priv, shared, doAction, now }) {
  const [systemId, setSystemId] = useState('');
  const [modeId, setModeId] = useState('');
  const [busy, setBusy] = useState(false);
  const available = priv.diagnosable || [];
  const manualSys = (shared.manual?.systems || []).find((s) => s.systemId === systemId);
  const cd = Math.max(0, Math.ceil(((priv.cooldowns?.diagnose || 0) - now()) / 1000));

  if (!available.length) return null;
  return (
    <div className="commit-panel">
      <div className="panel-title"><span>Commit diagnosis</span><span>{available.length} undiagnosed</span></div>
      <div className="commit-body">
        <select value={systemId} onChange={(e) => { setSystemId(e.target.value); setModeId(''); }} disabled={busy} aria-label="System">
          <option value="">Choose system…</option>
          {available.map((id) => <option key={id} value={id}>{shared.station.systems.find((s) => s.systemId === id)?.name || id}</option>)}
        </select>
        {manualSys && (
          <select value={modeId} onChange={(e) => setModeId(e.target.value)} disabled={busy} aria-label="Hypothesis">
            <option value="">Choose hypothesis…</option>
            {manualSys.candidates.map((c) => (
              <option key={c.modeId} value={c.modeId} disabled={shared.station.systems.find((s) => s.systemId === systemId)?.disprovenModes.includes(c.name)}>
                {c.name} — {c.signature.map((s) => `${s.label}=${s.value}`).join(' + ')}
              </option>
            ))}
          </select>
        )}
        <button className="commit" disabled={busy || !systemId || !modeId || cd > 0}
          onClick={async () => { setBusy(true); await doAction('diagnose', { systemId, modeId }); setBusy(false); }}>
          {cd > 0 ? `Recharging ${cd}s` : 'COMMIT DIAGNOSIS'}
        </button>
      </div>
    </div>
  );
}

function RepairPanel({ priv, shared, doAction, now }) {
  const systems = (priv.repairSystems || []).filter((s) => s.status === 'DIAGNOSED');
  if (!systems.length) {
    const controlled = (priv.repairSystems || []);
    if (!controlled.length) return null;
    return (
      <div className="commit-panel">
        <div className="panel-title"><span>Your repair controls</span></div>
        <div className="commit-body tiny muted">
          {controlled.map((s) => <div key={s.systemId}>{s.systemName}: {s.status === 'STABILISED' ? 'stabilised ✓' : 'diagnose the fault first'}</div>)}
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="grp"><span className="t">Your repair controls</span><span className="n">{systems.length} ready</span></div>
      <div className="actions">
        {systems.map((s) => <RepairCard key={s.systemId} sys={s} doAction={doAction} now={now} />)}
      </div>
    </div>
  );
}

function RepairCard({ sys, doAction, now }) {
  const [values, setValues] = useState(() => Object.fromEntries(sys.params.map((p) => [p.key, p.options[0]])));
  const [busy, setBusy] = useState(false);
  const lockLeft = Math.max(0, Math.ceil((sys.interlockUntil - now()) / 1000));
  return (
    <div className={`action repair ${lockLeft > 0 ? 'locked' : ''}`}>
      <div className="hd">
        <span className="nm">{sys.systemName} · {sys.modeName}</span>
        <span className={`lamp-meta ${lockLeft > 0 ? 'bad' : 'good'}`}>{lockLeft > 0 ? `INTERLOCK ${lockLeft}s` : 'READY'}</span>
      </div>
      {sys.prereq && <div className="risk">PREREQ · {sys.prereq}</div>}
      <div className="ctl col">
        {sys.params.map((p) => (
          <div key={p.key}>
            <div className="param-label">{p.label}</div>
            <div className="lever" role="group" aria-label={p.label} style={{ '--n': p.options.length, '--i': Math.max(0, p.options.indexOf(values[p.key])) }}>
              {p.options.map((o) => (
                <button key={o} className="pos" aria-pressed={values[p.key] === o} disabled={busy || lockLeft > 0}
                  onClick={() => setValues((v) => ({ ...v, [p.key]: o }))}>{o}</button>
              ))}
              <span className="knob" aria-hidden="true" />
            </div>
          </div>
        ))}
        <button className="commit" disabled={busy || lockLeft > 0}
          onClick={async () => { setBusy(true); await doAction('repair', { systemId: sys.systemId, values }); setBusy(false); }}>
          COMMIT REPAIR
        </button>
      </div>
    </div>
  );
}
