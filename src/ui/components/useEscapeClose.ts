import { useEffect, useRef } from 'react';

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], dialog[open]';
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], select:not([disabled]), [tabindex]:not([tabindex="-1"]), input[type="checkbox"]:not([disabled]), input[type="radio"]:not([disabled])';

// Let the browser traverse native controls (including each date segment).
// Only crossing the active dialog boundary should wrap to the opposite end.
function guardTab(e: KeyboardEvent, owner: HTMLElement): void {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !(e.target instanceof Element)) return;
  const panel = e.target.closest<HTMLElement>(MODAL_SELECTOR);
  if (!panel || panel instanceof HTMLDialogElement || !owner.contains(panel)) return;

  const edge = document.createElement('span');
  edge.tabIndex = 0;
  edge.dataset.tabGuard = '';
  edge.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
  edge.onfocus = () => {
    const stops = [...panel.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary, [tabindex], [contenteditable]')]
      .filter(el => !el.hasAttribute('data-tab-guard') && el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true }));
    const next = e.shiftKey ? stops.at(-1) : stops[0];
    if (!next && !panel.hasAttribute('tabindex')) panel.tabIndex = -1;
    (next ?? panel).focus();
    edge.remove();
  };
  if (e.shiftKey) panel.prepend(edge);
  else panel.append(edge);
  // The default Tab action runs before the next task. Leave no extra tab stop behind.
  setTimeout(() => edge.remove(), 0);
}

// CS-159: move focus into the newest modal unless autoFocus already placed it there.
// Text fields are skipped so opening a panel never raises the phone keyboard.
function focusIntoTopModal(top: HTMLElement): void {
  if (top.contains(document.activeElement)) return;
  const target = [...top.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].find((el) => el.getClientRects().length > 0);
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  if (!top.hasAttribute('tabindex')) top.setAttribute('tabindex', '-1');
  top.focus({ preventScroll: true });
}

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
    const modals = document.querySelectorAll<HTMLElement>(MODAL_SELECTOR);
    const top = modals[modals.length - 1];
    if (top) focusIntoTopModal(top);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && top) guardTab(e, top);
      if (e.key === 'Escape') {
        // CS-386: Android back dispatches Escape at window itself, where listeners run in
        // registration order, so this older modal would hear it before a newer editor or picker's
        // own capture handler and close everything. Leave it to the newest modal.
        if (e.target === window && top?.isConnected) {
          const open = document.querySelectorAll<HTMLElement>(MODAL_SELECTOR);
          if (open.length > 0 && open[open.length - 1] !== top) return;
        }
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
