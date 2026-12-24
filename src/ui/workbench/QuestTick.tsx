import { useEffect, useRef, useState } from 'react';
import type { QuestOutcome } from '../../domain/types';
import '../components/inkIcon.css';
import './questTick.css';

const OUTCOMES: { id: QuestOutcome; label: string; glyph: string }[] = [
  { id: 'on_time', label: 'On time', glyph: '✓' },
  { id: 'late', label: 'Late', glyph: '◷' },
  { id: 'missed', label: "Didn't do", glyph: '✕' },
];
const HOLD_MS = 500;

/**
 * CS-53: one tick per Quest. A tap or click records the occurrence, with On time or Late inferred by
 * the caller; on a ticked Quest it clears. Holding, right-clicking, the context-menu key, Shift+F10 or
 * Arrow Down opens the explicit On time, Late and Didn't do choices.
 */
export function QuestTick({
  title,
  outcome,
  onTick,
  onChoose,
}: {
  title: string;
  /** The recorded outcome for this occurrence, if any. */
  outcome: QuestOutcome | undefined;
  onTick: () => void;
  onChoose: (outcome: QuestOutcome) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const tick = useRef<HTMLButtonElement>(null);
  const hold = useRef<number | null>(null);
  const held = useRef(false);

  useEffect(() => {
    if (!menuOpen) return;
    wrap.current?.querySelector<HTMLButtonElement>('[role=menuitemradio][aria-checked=true], [role=menuitemradio]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [menuOpen]);

  const cancelHold = () => {
    if (hold.current !== null) window.clearTimeout(hold.current);
    hold.current = null;
  };
  const close = () => {
    setMenuOpen(false);
    tick.current?.focus();
  };
  const done = outcome === 'on_time' || outcome === 'late';
  // CS-558: nothing is drawn until there is an outcome, so a new Quest never looks finished.
  // CS-552: late is still a tick; the lateness is said in words beside it, never instead of it.
  const glyph = done ? '✓' : outcome === 'missed' ? '✕' : '';
  const state = outcome === 'late' ? 'done late' : outcome === 'on_time' ? 'done on time' : outcome === 'missed' ? "marked didn't do" : '';

  return (
    <div className="cs-outcome-group cs-quest-tick" ref={wrap}>
      <button
        ref={tick}
        type="button"
        className={`cs-outcome-btn o-${outcome ?? 'none'} ${outcome ? 'is-selected' : ''}`}
        aria-label={done ? `Untick ${title}, ${state}` : `Tick ${title}${state ? `, ${state}` : ''}`}
        aria-pressed={done}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={done ? `Ticked ${state === 'done late' ? 'late' : 'on time'}. Click to undo; hold or right-click for more` : 'Tick. Hold or right-click for On time, Late or Didn’t do'}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          held.current = false;
          cancelHold();
          hold.current = window.setTimeout(() => {
            held.current = true;
            setMenuOpen(true);
          }, HOLD_MS);
        }}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onContextMenu={(e) => {
          e.preventDefault();
          cancelHold();
          setMenuOpen(true);
        }}
        onKeyDown={(e) => {
          // Keyboard route to the choices: the context-menu key, Shift+F10 or Arrow Down.
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === 'ArrowDown') {
            e.preventDefault();
            setMenuOpen(true);
          }
        }}
        onClick={() => {
          if (held.current) {
            held.current = false;
            return;
          }
          onTick();
        }}
      >
        <span className={`${done ? 'cs-ink-tick ' : ''}cs-outcome-glyph`} aria-hidden="true">{glyph}</span>
      </button>
      {outcome === 'late' && <span className="cs-quest-tick-late" aria-hidden="true">late</span>}
      {menuOpen && (
        <div
          className="cs-quest-tick-menu"
          role="menu"
          aria-label={`Log outcome for ${title}`}
          onKeyDown={(e) => {
            const items = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]') ?? [])];
            const i = items.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'Escape' || e.key === 'Tab') {
              e.preventDefault();
              e.stopPropagation();
              close();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
              e.preventDefault();
              items[(i + 1) % items.length]?.focus();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
              e.preventDefault();
              items[(i - 1 + items.length) % items.length]?.focus();
            }
          }}
        >
          {OUTCOMES.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={outcome === o.id}
              className={`cs-outcome-btn o-${o.id} ${outcome === o.id ? 'is-selected' : ''}`}
              onClick={() => {
                onChoose(o.id);
                close();
              }}
            >
              <span className="cs-outcome-glyph" aria-hidden="true">{o.glyph}</span>
              <span>{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
