import React from 'react';
import { CONSOLES } from '../../../shared/config.js';
import { ConsoleIcon } from './Icons.jsx';

/**
 * The station manual. Public, identical for every player, and complete — the
 * rulebook that makes deduction fair. Signatures render as LCD chips in the
 * same visual language as the private readings they must be matched against.
 */
export default function Manual({ manual, station, defaultOpen = true }) {
  if (!manual) return null;
  return (
    <div className="panel ticked">
      <details className="manual-acc" open={defaultOpen}>
        <summary className="panel-title"><span>Station manual</span><span>shared · identical for all crew</span></summary>
        <div className="manual">
          {manual.systems.map((sys) => (
            <div className="manual-sys" key={sys.systemId}>
              <h4>
                <span>{sys.systemName}</span>
                <span className="who-line">
                  repair <ConsoleIcon id={sys.controlConsole} size={13} />
                  {sys.prereq && <em className="prereq">attitude CENTER</em>}
                </span>
              </h4>
              {sys.candidates.map((c) => {
                const state = station?.systems.find((s) => s.systemId === sys.systemId);
                const dead = state?.disprovenModes.includes(c.name);
                const confirmed = state?.status !== 'FAULTED' && state?.modeName === c.name;
                return (
                  <div className={`cand ${dead ? 'dead' : ''} ${confirmed ? 'hit' : ''}`} key={c.modeId}>
                    <div className="cn">
                      {c.name}
                      {confirmed && <span className="stamp ok">✓</span>}
                      {dead && <span className="stamp no">✕</span>}
                    </div>
                    <div className="sigchips" aria-label={`signature: ${c.signature.map((s) => `${s.label} ${s.value}`).join(' and ')}`}>
                      {c.signature.map((s, i) => (
                        <React.Fragment key={s.readingKey}>
                          {i > 0 && <span className="and">+</span>}
                          <span className="lcdchip"><span className="k">{s.label}</span><b>{s.value}</b></span>
                        </React.Fragment>
                      ))}
                    </div>
                    <div className="who">
                      <span className="w-lab">ears</span>
                      {c.signature.map((s) => <ConsoleIcon key={s.readingKey} id={s.console} size={12} />)}
                      <span className="w-lab">hands</span>
                      {[...new Set(c.params.map((p) => p.console))].map((cid) => <ConsoleIcon key={cid} id={cid} size={12} />)}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

          <div className="manual-sys">
            <h4><span>Documented dependencies</span><span className="who-line">cascades</span></h4>
            <div className="cascades">
              {manual.cascades.map((c, i) => (
                <span className="casc" key={i}>▲ {c}</span>
              ))}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
