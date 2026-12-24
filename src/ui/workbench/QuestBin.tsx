import type { BinnedQuest } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import './questBin.css';

/**
 * CS-66: removed Quests wait here, newest first, until restored. Each restore is one Undo step.
 * Hidden while the bin is empty.
 */
export function QuestBin({ bin }: { bin: readonly BinnedQuest[] | undefined }) {
  const { applyOperations } = useSheetStore();
  if (!bin?.length) return null;
  return (
    <section className="cs-quest-bin" aria-label="Quest bin">
      <h2>Quest bin <span>{bin.length}</span></h2>
      <ul>
        {[...bin].reverse().map((b) => (
          <li key={b.id} data-sensitive={b.quest.sensitive ? '' : undefined}>
            <span>
              {b.quest.title}
              <small>
                Removed {b.removedAt}
                {b.children.length > 0 && ` · ${b.children.length} sub-quest${b.children.length === 1 ? '' : 's'}`}
              </small>
            </span>
            <button type="button" className="cs-quest-bin-restore" aria-label={`Restore ${b.quest.title}`}
              onClick={() => applyOperations([{ type: 'restoreQuest', questId: b.id }])}>
              Restore
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
