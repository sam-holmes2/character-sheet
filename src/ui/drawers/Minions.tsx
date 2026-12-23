import { useState, type FormEvent } from 'react';
import { makeId } from '../../domain/actions';
import type { Enemy } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import './minions.css';

/** The real ways a boss shows up for this player, added here or from the chat. */
export function Minions({ enemy }: { enemy: Enemy }) {
  const { applyOperations } = useSheetStore();
  const [draft, setDraft] = useState('');
  const minions = enemy.minions ?? [];
  const add = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (!name) return;
    applyOperations([{ type: 'upsertMinion', enemyId: enemy.id, minion: { id: makeId('minion'), name } }]);
    setDraft('');
  };
  return (
    <section className="cs-minions" aria-label="Minions" data-sensitive={enemy.sensitive ? '' : undefined}>
      <strong>Minions</strong>
      {minions.length ? (
        <ul>
          {minions.map((m) => (
            <li key={m.id}>
              <span data-sensitive={m.sensitive ? '' : undefined}>{m.name}</span>
              <button type="button" className="cs-btn" aria-label={`Remove minion ${m.name}`} onClick={() => applyOperations([{ type: 'removeMinion', enemyId: enemy.id, minionId: m.id }])}>✕</button>
            </li>
          ))}
        </ul>
      ) : <p className="cs-muted">The real ways this shows up for you.</p>}
      <form onSubmit={add}>
        <input className="cs-input" type="text" aria-label="New minion" placeholder="Such as: scrolling in bed" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="cs-btn" disabled={!draft.trim()}>Add</button>
      </form>
    </section>
  );
}
