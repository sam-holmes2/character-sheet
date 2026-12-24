/**
 * Quest due-date editing and board ordering shared by every Quest surface
 * (Quest Board rows, Later rows, the Quests pop-out list and the quest drawer),
 * so a due date changes the same way wherever edited.
 */
import { dueTimeForDate } from './questSchedule';
import type { Quest, SheetOperation } from './types';

/** Which field a due-date edit changes for this quest. */
export type QuestDueField = 'nextDue' | 'dueDate' | 'occurrence' | 'none';

export function questDueField(quest: Pick<Quest, 'kind' | 'recurrence' | 'daysOfWeek'>): QuestDueField {
  if (quest.recurrence) return 'nextDue';
  if (quest.daysOfWeek?.length) return 'occurrence';
  // An unscheduled legacy habit has no date to move; its schedule lives in the drawer.
  if (quest.kind === 'regular') return 'none';
  return 'dueDate';
}

/** The date a due-date control shows (`YYYY-MM-DD`, or '' when undated). */
export function questDueValue(quest: Quest, occurrenceIso?: string): string {
  switch (questDueField(quest)) {
    case 'nextDue':
      return quest.nextDue ?? '';
    case 'dueDate':
      return quest.dueDate ?? '';
    case 'occurrence':
      return occurrenceIso ?? '';
    default:
      return '';
  }
}

/**
 * Ops that move `quest` to `toIso` ('' clears a one-off's date). A weekly habit moves
 * only the occurrence on `occurrenceIso`; a recurring quest moves its open occurrence.
 */
export function setQuestDueOps(quest: Quest, toIso: string, occurrenceIso?: string): SheetOperation[] {
  const field = questDueField(quest);
  if (field === 'nextDue') {
    if (!toIso || toIso === quest.nextDue) return [];
    // The same change as "Move to tomorrow", so its other days stay where they are.
    return [quest.nextDue ? { type: 'shiftQuestOccurrence', questId: quest.id, fromDateIso: quest.nextDue, toDateIso: toIso } : { type: 'updateQuest', questId: quest.id, patch: { nextDue: toIso } }];
  }
  if (field === 'dueDate') {
    const next = toIso || undefined;
    return next !== quest.dueDate ? [{ type: 'updateQuest', questId: quest.id, patch: { dueDate: next } }] : [];
  }
  if (field === 'occurrence') {
    return occurrenceIso && toIso && toIso !== occurrenceIso
      ? [{ type: 'shiftQuestOccurrence', questId: quest.id, fromDateIso: occurrenceIso, toDateIso: toIso }]
      : [];
  }
  return [];
}

export type QuestOrder = 'priority' | 'dayOrder';

/**
 * Board order: `priority` puts P1 first, then the soonest due; `dayOrder` keeps the
 * soonest due first. Undated items sort after dated ones of the same rank.
 */
export function sortBoardItems<T extends { quest: Quest; dateIso?: string }>(items: readonly T[], order: QuestOrder): T[] {
  const when = (i: T) => (i.dateIso ? `${i.dateIso}T${dueTimeForDate(i.quest, i.dateIso) ?? '99:99'}` : '9999-99-99');
  return [...items].sort((a, b) => {
    const byPrio = a.quest.priority - b.quest.priority;
    const byWhen = when(a).localeCompare(when(b));
    const primary = order === 'priority' ? byPrio || byWhen : byWhen || byPrio;
    return primary || a.quest.title.localeCompare(b.quest.title);
  });
}
