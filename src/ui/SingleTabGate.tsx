import { useEffect, useState, type ReactNode } from 'react';

/**
 * CS-12: one live tab per browser. Two tabs would share one device id and number their changes
 * the same, and sync would drop one tab's. The newest tab takes over; the older one steps aside.
 */
let lost = false;
const listeners = new Set<() => void>();

if (typeof navigator !== 'undefined' && navigator.locks) {
  navigator.locks
    .request('cs-sheet', { steal: true }, () => new Promise<never>(() => undefined))
    .catch(() => {
      lost = true;
      listeners.forEach((fn) => fn());
    });
}

export function SingleTabGate({ children }: { children: ReactNode }) {
  const [elsewhere, setElsewhere] = useState(lost);
  useEffect(() => {
    const fn = () => setElsewhere(true);
    listeners.add(fn);
    if (lost) fn();
    return () => void listeners.delete(fn);
  }, []);
  if (!elsewhere) return <>{children}</>;
  return (
    <main className="cs-other-tab" style={{ display: 'grid', placeContent: 'center', justifyItems: 'center', gap: '1rem', minHeight: '100vh' }}>
      <p>Character Sheet is open in another tab.</p>
      <button type="button" className="cs-btn cs-btn-gold" onClick={() => window.location.reload()}>
        Use it here
      </button>
    </main>
  );
}
