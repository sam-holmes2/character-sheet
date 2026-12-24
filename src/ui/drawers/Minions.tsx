import type { FormEvent } from 'react';
import { makeId } from '../../domain/actions';
import { SHARED_EXAMPLES } from '../../domain/sharedExamples';
import { ExamplePicks } from '../components/ExamplePicks';
import type { Enemy, SheetOperation } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import './minions.css';

/** Minion words being typed: one new name, and changed names by id. */
export type MinionDraft = { added: string; names: Record<string, string> };
export const NO_MINION_DRAFT: MinionDraft = { added: '', names: {} };

/** What the typed words change, so closing the page saves them too. */
export function minionOps(enemy: Enemy, { added, names }: MinionDraft): SheetOperation[] {
  const changed = (enemy.minions ?? []).flatMap((m) => {
    const name = names[m.id]?.trim();
    return name && name !== m.name ? [{ ...m, name }] : [];
  });
  const minions = added.trim() ? [...changed, { id: makeId('minion'), name: added.trim() }] : changed;
  return minions.map((minion) => ({ type: 'upsertMinion', enemyId: enemy.id, minion }));
}

/** The real ways a boss shows up for this player, added here or from the chat. Each name is edited where it stands. */
export function Minions({ enemy, draft, onDraft }: { enemy: Enemy; draft: MinionDraft; onDraft: (draft: MinionDraft) => void }) {
  const { applyOperations } = useSheetStore();
  const minions = enemy.minions ?? [];
  const addNamed = (name: string) => applyOperations([{ type: 'upsertMinion', enemyId: enemy.id, minion: { id: makeId('minion'), name } }]);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.added.trim()) return;
    applyOperations(minionOps(enemy, { added: draft.added, names: {} }));
    onDraft({ ...draft, added: '' });
  };
  const saveNames = () => {
    const ops = minionOps(enemy, { added: '', names: draft.names });
    if (ops.length) applyOperations(ops);
    onDraft({ ...draft, names: {} });
  };
  return (
    <section className="cs-minions" aria-label="Minions" data-sensitive={enemy.sensitive ? '' : undefined}>
      <strong>Minions</strong>
      {minions.length ? (
        <ul>
          {minions.map((m) => (
            <li key={m.id}>
              <GrowingTextarea className="cs-textarea" aria-label={`Minion ${m.name}`} data-sensitive={m.sensitive ? '' : undefined}
                value={draft.names[m.id] ?? m.name} onBlur={saveNames}
                onSubmitKey={() => (document.activeElement as HTMLElement | null)?.blur()}
                onChange={(e) => onDraft({ ...draft, names: { ...draft.names, [m.id]: e.target.value.replace(/\s*\n\s*/g, ' ') } })} />
              <button type="button" className="cs-btn" aria-label={`Remove minion ${m.name}`} onClick={() => applyOperations([{ type: 'removeMinion', enemyId: enemy.id, minionId: m.id }])}>✕</button>
            </li>
          ))}
        </ul>
      ) : <p className="cs-muted">The real ways this shows up for you.</p>}
      {!minions.length && <ExamplePicks names={SHARED_EXAMPLES.minions} taken={[]} onPick={addNamed} />}
      <form onSubmit={add}>
        <input className="cs-input" type="text" aria-label="New minion" placeholder="In your own words" value={draft.added} onChange={(e) => onDraft({ ...draft, added: e.target.value })} />
        <button type="submit" className="cs-btn" disabled={!draft.added.trim()}>Add</button>
      </form>
    </section>
  );
}
