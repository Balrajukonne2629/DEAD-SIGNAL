import React from 'react';

export default function Toasts({ items }) {
  if (!items.length) return null;
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((t) => (
        <div className={`toast ${t.kind}`} key={t.id}>{t.message}</div>
      ))}
    </div>
  );
}
