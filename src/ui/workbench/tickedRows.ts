import { tickDay } from '../../domain/questSchedule';
import type { Quest } from '../../domain/types';

export interface PlacedRow { quest: Quest; dateIso?: string }

/**
 * CS-552: a Quest just ticked keeps its place in Now, so it can be unticked where it was.
 * `held` is the list as it stood at the tick; choosing a new date takes a Quest out of it.
 */
export function withTicked(open: PlacedRow[], held: { id: string; dateIso?: string }[], quests: readonly Quest[], todayIso: string): PlacedRow[] {
  const kept = held.flatMap(({ id, dateIso }) => {
    const still = open.find((r) => r.quest.id === id);
    if (still) return [still];
    const quest = quests.find((q) => q.id === id);
    const day = tickDay(dateIso, todayIso);
    return quest && (quest.completionStatus?.[day] || quest.completedDates.includes(day)) ? [{ quest, dateIso }] : [];
  });
  return [...kept, ...open.filter((r) => !held.some((h) => h.id === r.quest.id))];
}
