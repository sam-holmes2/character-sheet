import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GrowingTextarea } from './GrowingTextarea';
import { useEscapeClose } from './useEscapeClose';
import './itemPage.css';

/**
 * An item's page over whatever opened it. Escape, Close or an outside click closes only this page and
 * focus returns to the button that opened it. Portalled, so no list can cut it off or push it off screen.
 */
export function ItemDialog({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEscapeClose(true, onClose);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (open[open.length - 1] !== root.current) return;
      e.stopImmediatePropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const root = useRef<HTMLDivElement>(null);
  return createPortal(
    // React events bubble through the portal, so stop here to keep the page behind open.
    <div className="cs-backdrop is-center cs-item-dialog" role="dialog" aria-modal="true" aria-label={label} ref={root}
      onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="cs-modal cs-item-page" onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>,
    document.body,
  );
}

/** The bar of an item's page. It stays at the top while the page scrolls, so Close is always in reach. */
export function ItemHead({ children, actions, onClose, closeLabel = 'Close' }: {
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="cs-item-head">
      <strong>{children}</strong>
      <div className="cs-tier-actions">
        {actions}
        <button type="button" className="cs-btn" onClick={onClose}>{closeLabel}</button>
      </div>
    </div>
  );
}

/**
 * An item's name and description, first on its page. They read as plain text and are edited where they
 * stand, by tapping them. Both grow with their words, so nothing is cut off or scrolls inside a box.
 */
export function ItemWords({ name, onName, nameLabel = 'Name', description, onDescription, placeholder, sensitive, autoFocus, children }: {
  name: string;
  onName: (text: string) => void;
  nameLabel?: string;
  description: string;
  onDescription: (text: string) => void;
  placeholder: string;
  sensitive?: boolean;
  autoFocus?: boolean;
  children?: ReactNode;
}) {
  return (
    // Field values are not text nodes, so Hiding sensitive needs the explicit mark (CS-166).
    <div className="cs-item-words" data-sensitive={sensitive ? '' : undefined}>
      <GrowingTextarea className="cs-item-name" aria-label={nameLabel} placeholder={nameLabel} value={name} autoFocus={autoFocus}
        // A name is one line, so a pasted line break becomes a space and Enter just finishes.
        onChange={(e) => onName(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onSubmitKey={() => (document.activeElement as HTMLElement | null)?.blur()} />
      <GrowingTextarea className="cs-item-description" aria-label="Description" placeholder={placeholder} value={description}
        onChange={(e) => onDescription(e.target.value)} />
      {children}
    </div>
  );
}
