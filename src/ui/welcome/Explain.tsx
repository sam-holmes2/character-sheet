import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { keyIdea, type KeyIdeaId } from '../../domain/keyIdeas';
import { PhoneSheet } from '../mobile/PhoneSheet';
import { useIsPhone } from '../mobile/useIsPhone';
import { ideaArt } from './ideaArt';
import './explain.css';

const NOTE_WIDTH = 280;

/**
 * One key idea, explained where it is met: the word itself is quietly underlined. The phone raises a sheet from
 * the bottom on a tap; the web opens a note beside the word on hover, keyboard focus or a click.
 */
export function Explain({ idea, children }: { idea: KeyIdeaId; children: ReactNode }) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const [spot, setSpot] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0, top: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const id = useId();
  const { label, line } = keyIdea(idea);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // First in line for Escape, so it closes this note and not the window behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
      button.current?.focus({ preventScroll: true });
    };
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!note.current?.contains(at) && !button.current?.contains(at)) close();
    };
    document.addEventListener('keydown', onKey, true);
    if (!phone) {
      document.addEventListener('pointerdown', onDown, true);
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
    }
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open, phone]);

  const show = () => {
    const r = button.current!.getBoundingClientRect();
    const left = Math.max(12, Math.min(r.left, window.innerWidth - NOTE_WIDTH - 12));
    // Above the word when there is room, so it never covers the button people came for.
    setSpot(r.top > 130 ? { left, bottom: window.innerHeight - r.top + 8 } : { left, top: r.bottom + 8 });
    setOpen(true);
  };

  const body = (
    <>
      <img src={ideaArt(idea)} alt="" />
      <p><strong>{label}</strong>{line}</p>
    </>
  );

  return (
    <>
      <button ref={button} type="button" className="cs-explain-word"
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); show(); }}
        onPointerEnter={(e) => { if (!phone && e.pointerType === 'mouse') show(); }}
        onPointerLeave={(e) => { if (!phone && e.pointerType === 'mouse') setOpen(false); }}
        onFocus={(e) => { if (!phone && e.currentTarget.matches(':focus-visible')) show(); }}
        onBlur={() => { if (!phone) setOpen(false); }}>
        {children}
      </button>
      {open ? createPortal(
        // React events bubble through the portal; stop them so what holds the word does not act on them.
        <div onClick={(e) => e.stopPropagation()}>
          {phone ? (
            <PhoneSheet label={`What ${label} means`} onClose={() => setOpen(false)} returnFocus={button}>
              <div id={id} className="cs-explain-sheet">
                {body}
                <button type="button" className="cs-btn cs-btn-gold" onClick={() => setOpen(false)}>Got it</button>
              </div>
            </PhoneSheet>
          ) : (
            <div ref={note} id={id} className="cs-explain-note" role="status" style={{ width: NOTE_WIDTH, ...spot }} onClick={() => setOpen(false)}>{body}</div>
          )}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
