import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

/**
 * Sheet that rises from the bottom of the phone. CS-400: a native modal dialog, so the page behind is inert;
 * Tab wraps inside and focus goes back to the button that opened it.
 */
export function PhoneSheet({ label, onClose, returnFocus, focusFirst, children }: {
  label: string;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  /** What to focus on opening. Leave out where the keyboard would cover the choices. */
  focusFirst?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (focusFirst) el.querySelector<HTMLElement>(focusFirst)?.focus();
    return () => {
      el.close();
      returnFocus.current?.focus({ preventScroll: true });
    };
  }, [returnFocus, focusFirst]);

  const keepTabInside = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('textarea, input, button:not(:disabled)')];
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (stops.length > 1 && document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
  };

  return (
    <dialog
      ref={dialog}
      className="csm-scrim"
      aria-label={label}
      onKeyDown={keepTabInside}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      // Chrome may close without cancel; StrictMode's remount reopens before this fires, hence the open check.
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {children}
    </dialog>
  );
}
