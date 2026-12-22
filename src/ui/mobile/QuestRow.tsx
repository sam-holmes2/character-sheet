import { useRef, useState } from 'react';
import type { Quest } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { questArtwork } from '../questArtwork';
import { QUEST_KIND_META } from '../format';
import { tapHaptic } from './haptics';

const LONG_PRESS_MS = 450;
const BURST_MS = 420;

interface QuestRowProps {
  quest: Quest;
  title: string;
  why?: string | null;
  due?: { label: string; urgent: boolean; overdue?: boolean } | null;
  canStart?: boolean;
  done?: boolean;
  onTick: (quest: Quest) => void;
  onOpen: (questId: string) => void;
}

/** Tap the row to tick, hold it (or tap the arrow) for the details. */
export function QuestRow({ quest, title, why, due, canStart, done = false, onTick, onOpen }: QuestRowProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const [burst, setBurst] = useState(false);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const tick = () => {
    if (held.current || burst) return;
    if (done) {
      onTick(quest);
      return;
    }
    // Let the green burst show before the row leaves the list.
    setBurst(true);
    setTimeout(() => {
      setBurst(false);
      onTick(quest);
    }, BURST_MS);
  };
  return (
    <div className={`csm-quest prio-${quest.priority} ${done ? 'is-done' : ''} ${burst ? 'is-burst' : ''}`} data-quest={quest.id}>
      <button
        type="button"
        className="csm-quest-tick"
        aria-label={done ? `Unmark ${title}` : `Complete ${title}`}
        onPointerDown={() => {
          held.current = false;
          timer.current = setTimeout(() => {
            held.current = true;
            tapHaptic();
            onOpen(quest.id);
          }, LONG_PRESS_MS);
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
        onClick={tick}
      >
        <span className="csm-quest-icon">
          <img src={questArtwork(quest.title, QUEST_KIND_META[quest.kind].icon)} alt="" />
          {done || burst ? <span className="csm-quest-check" aria-hidden="true">✓</span> : null}
          {burst ? <span className="cs-spark-burst" aria-hidden="true" /> : null}
        </span>
        <span className="csm-quest-text">
          <span className="csm-quest-title">{title}</span>
          {why && !done ? <span className="csm-quest-why">{why}</span> : null}
        </span>
        {due && !done ? <span className={`csm-due ${due.overdue ? 'is-overdue' : due.urgent ? 'is-urgent' : ''}`}>{due.label}</span> : null}
      </button>
      {canStart && !done ? (
        <button type="button" className="csm-start" onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}>
          ▶ Start
        </button>
      ) : (
        <button type="button" className="csm-more-btn" aria-label={`Open ${title}`} onClick={() => onOpen(quest.id)}>
          ›
        </button>
      )}
    </div>
  );
}
