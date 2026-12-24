import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useSheetStore } from '../../state/useSheetStore';
import { BELT_TIERS, getBeltProgress } from '../../domain/belts';
import { ENEMY_TIER_MEANING, SKILL_TIER_MEANING } from '../../domain/tierMeaning';
import { useIsPhone } from '../mobile/useIsPhone';
import { useEscapeClose } from '../components/useEscapeClose';
import './tierPicker.css';

export function DragRange({
  label,
  value,
  text,
  min,
  max,
  preview,
  save,
}: {
  label: string;
  value: number;
  text: string;
  min: number;
  max: number;
  preview: (value: number | null) => void;
  save: (value: number) => void;
}) {
  // Preview continuously, but keep the whole drag in one Undo snapshot.
  const dragging = useRef(false);
  return (
    <input
      className={`cs-tier-range ${max - min === 4 ? 'is-five' : ''}`}
      style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      type="range"
      aria-label={label}
      aria-valuetext={text}
      min={min}
      max={max}
      step={1}
      value={value}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onChange={(e) => (dragging.current ? preview : save)(e.currentTarget.valueAsNumber)}
      onPointerUp={(e) => {
        if (!dragging.current || !e.isPrimary) return;
        dragging.current = false;
        save(e.currentTarget.valueAsNumber);
        preview(null);
      }}
      onLostPointerCapture={() => {
        if (dragging.current) preview(null);
        dragging.current = false;
      }}
    />
  );
}

export function TierPicker({
  name,
  art,
  mastery,
  rank,
  save,
  words,
  after,
  children,
}: {
  name: string;
  art: (rank: number) => string;
  mastery?: number;
  rank: number;
  save: (value: number) => void;
  /** The item's name and description, under the portrait on the web and first on the phone. */
  words: ReactNode;
  /** The rest of the page, after the level. */
  after: ReactNode;
  children?: ReactNode;
}) {
  const { undo, canUndo } = useSheetStore();
  const phone = useIsPhone();
  const [draft, preview] = useState<number | null>(null);
  const [fineTune, setFineTune] = useState(false);
  // CS-185: tap a painting to see that one full size; viewing never saves.
  const [enlarged, setEnlarged] = useState<number | null>(null);
  const popOpen = fineTune || enlarged !== null;
  const popRef = useRef<HTMLDivElement>(null);
  const skill = mastery !== undefined;
  const saved = mastery ?? rank;
  const value = draft ?? saved;
  const tier = skill ? getBeltProgress(value).belt : BELT_TIERS[value - 1]!;
  const selected = tier.index + 1;
  const caption = skill ? tier.label + ' · ' + value + '%' : 'Rank ' + tier.roman;
  const score = (n: number) => (skill ? (rank === n ? mastery : BELT_TIERS[n - 1]!.minMastery) : n);
  const commit = (next: number) => {
    if (next !== saved) save(next);
  };
  // CS-394: a horizontal swipe on a Skill portrait (web) or its five pictures (phone) moves one tier and saves it at once (one Undo step).
  // Left reveals the next tier, right the previous. Vertical drags stay page scrolls (touch-action: pan-y).
  const swipeStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const swipeTo = (next: number) => {
    if (!skill || next < 1 || next > 5 || next === selected) return;
    commit(score(next));
  };
  const closeFineTune = () => setFineTune(false);
  const closePop = () => {
    setFineTune(false);
    setEnlarged(null);
  };
  // Returns focus to the button that opened the pop-out; Escape is claimed below so the parent editor stays open.
  useEscapeClose(popOpen, closePop);
  useEffect(() => {
    if (!popOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      closePop();
    };
    window.addEventListener('keydown', onKey, true);
    popRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [popOpen]);

  /** Any drag is not a tap, so it never opens the enlarged painting. */
  const open = (picture: number) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    setEnlarged(picture);
  };
  /** A new press on a picture is a fresh start: a touch swipe sends no click to clear the last drag. */
  const fresh = () => {
    dragged.current = false;
  };
  const swipe = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      swipeStart.current = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    },
    onKeyDown: fresh,
    onPointerCancel: () => {
      swipeStart.current = null;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const start = swipeStart.current;
      swipeStart.current = null;
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 10) dragged.current = true;
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      swipeTo(selected + (dx < 0 ? 1 : -1));
    },
  };
  const large = enlarged === null ? null : BELT_TIERS[enlarged - 1]!;
  const largeName = large && name + ' · ' + (skill ? large.label : 'Rank ' + large.roman);

  return (
    <section className="cs-tier-picker">
      <div className="cs-tier-who">
        {phone ? null : (
          <button
            type="button"
            className="cs-tier-portrait"
            aria-label={'Enlarge ' + name + ' · ' + caption}
            aria-haspopup="dialog"
            aria-expanded={enlarged === selected}
            {...swipe}
            onPointerDown={(e) => {
              swipe.onPointerDown(e);
              // Keep the release on the portrait even when a mouse drag ends outside it.
              if (e.isPrimary) e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onClick={() => open(selected)}
          >
            <img className="cs-portrait-frame cs-detail-art" src={art(selected)} alt={name + ' · ' + caption} draggable={false} />
          </button>
        )}
        {words}
      </div>
      <div className="cs-tier-controls">
        <h3>{skill ? 'Mastery' : 'Level'}</h3>
        <div className="cs-tier-gallery" {...(phone && skill ? swipe : { onPointerDown: fresh, onKeyDown: fresh })}>
          {BELT_TIERS.map(({ index, roman, label, minMastery }) => (
            <button
              className="cs-tier-choice"
              type="button"
              key={roman}
              aria-current={selected === index + 1 ? 'true' : undefined}
              aria-haspopup="dialog"
              aria-expanded={enlarged === index + 1}
              aria-label={skill ? label + ' from ' + minMastery + '%' : 'Rank ' + roman}
              onClick={() => open(index + 1)}
            >
              <img src={art(index + 1)} alt="" draggable={false} />
              {roman}
            </button>
          ))}
        </div>
        <DragRange
          label={skill ? 'Skill tier' : 'Enemy rank'}
          min={1}
          max={5}
          value={selected}
          text={tier.roman + ' of V' + (skill ? ' · ' + caption : '')}
          preview={(n) => preview(n === null ? null : score(n))}
          save={(n) => commit(score(n))}
        />
        <p className="cs-tier-meaning" role="status">{(skill ? SKILL_TIER_MEANING : ENEMY_TIER_MEANING)[selected - 1]}</p>
        {/* Phones leave out the exact percent, so a phone skill with nothing to undo has no row here. */}
        {!skill || !phone || canUndo ? (
          <div className="cs-tier-caption">
            {!skill ? children : phone ? null : (
              <button type="button" className="cs-btn" aria-haspopup="dialog" aria-expanded={fineTune} onClick={() => setFineTune(true)}>
                Fine-tune mastery · {value}%
              </button>
            )}
            {canUndo ? <button type="button" className="cs-btn" onClick={() => undo()}>Undo last edit</button> : null}
          </div>
        ) : null}
        {skill && fineTune && (
          <div
            className="cs-backdrop is-center cs-tier-popout"
            role="dialog"
            aria-modal="true"
            aria-label={name + ' mastery'}
            onClick={(e) => {
              // Stop here so an outside click closes only this pop-out, not the parent editor.
              e.stopPropagation();
              closeFineTune();
            }}
          >
            <div className="cs-modal cs-tier-popout-panel" ref={popRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
              <div className="cs-tier-header">
                <strong>Fine-tune mastery · {value}%</strong>
                <button type="button" className="cs-btn" onClick={closeFineTune}>
                  Close
                </button>
              </div>
              <DragRange
                label="Skill mastery"
                min={0}
                max={100}
                value={value}
                text={value + '%'}
                preview={preview}
                save={commit}
              />
              {children}
            </div>
          </div>
        )}
        {enlarged !== null && (
          <div
            className="cs-backdrop is-center cs-tier-popout"
            role="dialog"
            aria-modal="true"
            aria-label={name + ' artwork'}
            onClick={(e) => {
              e.stopPropagation();
              closePop();
            }}
          >
            <div className="cs-modal cs-tier-popout-panel cs-tier-enlarged" ref={popRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
              <div className="cs-tier-header">
                <strong>{largeName}</strong>
                <button type="button" className="cs-btn" onClick={closePop}>
                  Close
                </button>
              </div>
              <img className="cs-portrait-frame" src={art(enlarged)} alt={largeName + ', enlarged'} />
            </div>
          </div>
        )}
        {after}
      </div>
    </section>
  );
}
