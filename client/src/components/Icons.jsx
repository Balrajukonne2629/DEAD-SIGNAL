import React from 'react';

/* Tiny geometric glyphs per console, so "who holds this" reads as a picture,
   not a sentence. */
export function ConsoleIcon({ id, size = 14 }) {
  const c = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const s = { width: size, height: size, flex: 'none' };
  const base = id?.replace(/2$/, '');
  const two = id?.endsWith('2');
  const body = {
    ENG: <path d="M14.5 6.5a4 4 0 0 0-5.6 4.9L4 16.3V20h3.7l4.9-4.9a4 4 0 0 0 4.9-5.6l-2.8 2.8-2.5-.7-.7-2.5z" {...c} />,
    LIFE: <><rect x="4" y="4" width="16" height="16" rx="3" {...c} /><path d="M7.5 9h9M7.5 12.5h9M7.5 16h6" {...c} strokeWidth="1.4" /></>,
    NAV: <><circle cx="12" cy="12" r="8.5" {...c} /><path d="M12 12L18 7" {...c} /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></>,
    COM: <><path d="M5 15a9 9 0 0 1 14 0" {...c} transform="rotate(180 12 11)" /><circle cx="12" cy="15.5" r="1.8" fill="currentColor" /><path d="M12 17v4" {...c} /></>,
    SEC: <path d="M12 2.8l7.5 4.2v6.2c0 4.6-3.2 7.4-7.5 8.9-4.3-1.5-7.5-4.3-7.5-8.9V7z" {...c} />,
    ANA: <path d="M3.5 12h4l2.5-6 4 12 2.5-6h4" {...c} />,
  }[base] || <circle cx="12" cy="12" r="8" {...c} />;
  return (
    <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
      {body}
      {two && <circle cx="19.5" cy="19.5" r="3.4" fill="#0b1218" stroke="currentColor" strokeWidth="1.4" />}
    </svg>
  );
}
