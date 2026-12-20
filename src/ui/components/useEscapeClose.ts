import { useEffect, useRef } from 'react';

export function useEscapeClose(active: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const openerRef = useRef<HTMLElement | null>(null);
  const wasActiveRef = useRef(false);
  const restorePendingRef = useRef(false);

  // Capture focus before DOM commit so modal autoFocus cannot mask the launcher.
  if (active && !wasActiveRef.current && typeof document !== 'undefined') {
    const current = document.activeElement;
    openerRef.current = current instanceof HTMLElement && current !== document.body ? current : null;
  }

  useEffect(() => {
    if (!active) {
      wasActiveRef.current = false;
      return;
    }
    wasActiveRef.current = true;
    restorePendingRef.current = false;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const opener = openerRef.current;
      restorePendingRef.current = true;
      // Defer past StrictMode's immediate simulated remount before restoring focus.
      queueMicrotask(() => {
        if (!restorePendingRef.current) return;
        restorePendingRef.current = false;
        wasActiveRef.current = false;
        openerRef.current = null;
        if (opener && opener.isConnected) {
          opener.focus();
        }
      });
    };
  }, [active]);
}
