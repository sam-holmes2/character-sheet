import '../drawers/detailPopouts.css';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Enabled, rendered controls inside the panel, in Tab order. */
function focusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
}

/**
 * CS-235: a group (Ally Artwork, an item's linked Skills, Enemies & Quests) opens as a pop-out over
 * its editor, not a native details (the CS-234 drawer pattern). The editor owns the choice and
 * fields, so closing keeps unsaved edits. Escape closes only this, whatever it opened from, and focus
 * returns to the button. Portalled so Enter cannot submit the editor.
 * CS-387: Tab from the last control wraps to Close and Shift+Tab from Close (or the panel) wraps to
 * the last control, so keyboard focus never reaches the editor, the sheet or BODY behind it.
 */
export function EditorPopout({ label, title, open, onOpenChange, children, within }: {
  label: string; title: string; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
  /** The native modal this opens from: anything outside one sits behind it and cannot be used. */
  within?: HTMLElement | null;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) panelRef.current?.focus();
    else if (wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const close = () => onOpenChange(false);
  const closeRef = useRef(close);
  closeRef.current = close;
  // Heard before what it opened from, or Escape would close both, as it did with the whole chat behind Settings.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const all = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (!panelRef.current || all[all.length - 1] !== panelRef.current.parentElement) return;
      // A native dialog behind it would otherwise be sent its own cancel, and close as well.
      e.preventDefault();
      e.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const containTab = (e: KeyboardEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (e.key !== 'Tab' || !panel) return;
    const items = focusables(panel);
    if (items.length === 0) {
      e.preventDefault();
      panel.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = active instanceof HTMLElement && items.includes(active);
    if (e.shiftKey && (!inside || active === first)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (!inside || active === last)) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button type="button" ref={buttonRef} className="cs-btn cs-detail-popout-open" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => onOpenChange(true)}>
        {label}
      </button>
      {open && createPortal(
        <div
          className="cs-backdrop is-center cs-detail-popout"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => {
            // React events bubble through the portal, so stop here to keep the editor open.
            e.stopPropagation();
            close();
          }}
        >
          <div className="cs-modal cs-detail-popout-panel" ref={panelRef} tabIndex={-1}
            onClick={(e) => e.stopPropagation()} onKeyDown={containTab}>
            <div className="cs-tier-header">
              <strong>{title}</strong>
              <button type="button" className="cs-btn" onClick={close}>
                Close
              </button>
            </div>
            {children}
          </div>
        </div>,
        within ?? document.body,
      )}
    </>
  );
}
