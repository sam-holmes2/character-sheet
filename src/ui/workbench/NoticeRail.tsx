import { useEffect, useRef, useState } from 'react';
import { useSheetStore } from '../../state/useSheetStore';
import { showMs } from '../showMs';

export function NoticeRail() {
  const { lastNotice, noticeStays, dismissNotice } = useSheetStore();

  // Minimal: only speak up for a fresh notice. Undo lives once, in the dock.
  return lastNotice ? <Notice key={lastNotice} text={lastNotice} stays={noticeStays} onGone={dismissNotice} /> : null;
}

function Notice({ text, stays, onGone }: { text: string; stays: boolean; onGone: () => void }) {
  const [held, setHeld] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;

  // It takes clicks meant for what is under it, so it goes once there was time to read it.
  useEffect(() => {
    if (held || stays) return;
    const id = setTimeout(() => gone.current(), showMs(text));
    return () => clearTimeout(id);
  }, [text, stays, held]);

  return (
    <aside
      className="cs-notice-rail"
      aria-label="Status"
      onContextMenu={(e) => {
        e.preventDefault();
        onGone();
      }}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      title="Right-click to dismiss"
    >
      <span className="cs-notice-text" title={text}>
        {text}
      </span>
      <button type="button" className="cs-btn" onClick={onGone} aria-label="Dismiss notice">
        ×
      </button>
    </aside>
  );
}
