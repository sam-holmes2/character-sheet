import { useState } from 'react';
import type { Quest } from '../../domain/types';
import { OPEN_WORKOUT_EVENT } from '../../domain/workout';
import { onQuestFocus } from '../questFocus';
import '../components/inkIcon.css';
import { questArtwork } from '../questArtwork';
import { QUEST_KIND_META } from '../format';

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

/** The circle ticks it off. The rest of the row opens the details. */
export function QuestRow({ quest, title, why, due, canStart, done = false, onTick, onOpen }: QuestRowProps) {
  const [burst, setBurst] = useState(false);
  const tick = () => {
    if (burst) return;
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
  const start = canStart && !done;
  return (
    <div className={`csm-quest prio-${quest.priority} ${done ? 'is-done' : ''} ${burst ? 'is-burst' : ''}`} data-quest={quest.id} onFocus={onQuestFocus}>
      <button type="button" className="csm-quest-tick" aria-label={done ? `Unmark ${title}` : `Complete ${title}`} onClick={tick}>
        <span className={done || burst ? 'cs-ink-tick' : undefined} aria-hidden="true">{done || burst ? '✓' : ''}</span>
        {burst ? <span className="cs-spark-burst" aria-hidden="true" /> : null}
      </button>
      <button type="button" className="csm-quest-open" aria-label={`Open ${title}`} onClick={() => onOpen(quest.id)}>
        <img className="csm-quest-icon" src={questArtwork(quest.title, QUEST_KIND_META[quest.kind].icon)} alt="" />
        <span className="csm-quest-text">
          <span className="csm-quest-title">{title}</span>
          {why && !done ? <span className="csm-quest-why">{why}</span> : null}
        </span>
        {due && !done ? <span className="csm-due">{due.label}</span> : null}
        {start ? null : <span className="csm-chevron" aria-hidden="true">›</span>}
      </button>
      {start ? (
        <button type="button" className="csm-start" onClick={() => window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))}>
          ▶ Start
        </button>
      ) : null}
    </div>
  );
}
