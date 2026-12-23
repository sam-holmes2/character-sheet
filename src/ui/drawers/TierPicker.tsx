import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSheetStore } from '../../state/useSheetStore';
import { BELT_TIERS, getBeltProgress } from '../../domain/belts';
import { useEscapeClose } from '../components/useEscapeClose';
import './tierPicker.css';

function DragRange({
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
      className="cs-tier-range"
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
  children,
}: {
  name: string;
  art: (rank: number) => string;
  mastery?: number;
  rank: number;
  save: (value: number) => void;
  children: ReactNode;
}) {
  const { undo, canUndo } = useSheetStore();
  const [draft, preview] = useState<number | null>(null);
  const [fineTune, setFineTune] = useState(false);
  // CS-185: tap the portrait for the full-size painting; viewing never saves.
  const [enlarged, setEnlarged] = useState(false);
  const popOpen = fineTune || enlarged;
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
  const closeFineTune = () => setFineTune(false);
  const closePop = () => {
    setFineTune(false);
    setEnlarged(false);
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

  return (
    <section className="cs-tier-picker">
      <button
        type="button"
        className="cs-tier-portrait"
        aria-label={'Enlarge ' + name + ' · ' + caption}
        aria-haspopup="dialog"
        aria-expanded={enlarged}
        onClick={() => setEnlarged(true)}
      >
        <img className="cs-portrait-frame cs-detail-art" src={art(selected)} alt={name + ' · ' + caption} />
      </button>
      <div className="cs-tier-controls">
        <div className="cs-tier-caption">
          <strong>{skill ? 'Tier ' + tier.roman + ' · ' + caption : caption}</strong>
          {!skill && children}
        </div>
        <div className="cs-tier-gallery">
          {BELT_TIERS.map(({ index, roman, label, minMastery }) => (
            <button
              className="cs-tier-choice"
              type="button"
              key={roman}
              aria-pressed={selected === index + 1}
              aria-label={skill ? label + ' from ' + minMastery + '%' : 'Rank ' + roman}
              onClick={() => commit(score(index + 1))}
            >
              <img src={art(index + 1)} alt="" />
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
        {canUndo ? (
          <div className="cs-tier-actions">
            <button type="button" className="cs-btn" onClick={() => undo()}>Undo last edit</button>
          </div>
        ) : null}
        {skill && (
          <button
            type="button"
            className="cs-btn cs-tier-fine"
            aria-haspopup="dialog"
            aria-expanded={fineTune}
            onClick={() => setFineTune(true)}
          >
            Fine-tune mastery · {value}%
          </button>
        )}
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
        {enlarged && (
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
                <strong>{name} · {caption}</strong>
                <button type="button" className="cs-btn" onClick={closePop}>
                  Close
                </button>
              </div>
              <img className="cs-portrait-frame" src={art(selected)} alt={name + ' · ' + caption + ', enlarged'} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
