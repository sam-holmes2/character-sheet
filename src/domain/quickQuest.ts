import { addDaysIso } from './belts';
import type { NewQuestInput } from './types';

export type QuestRepeat = 'once' | 'daily' | 'days';

export interface QuickQuestDraft {
  title: string;
  repeat: QuestRepeat;
  /** JavaScript weekdays, used when `repeat` is `days`. */
  days: readonly number[];
  /** `HH:MM`, or empty for no time. */
  time: string;
}

/**
 * A quest from the phone's short form. It always lands somewhere the player can see: an untimed one-off is
 * P1, so it lists under Now, and a timed one-off is due today, or tomorrow once that time has passed.
 */
export function quickQuest({ title, repeat, days, time }: QuickQuestDraft, todayIso: string, now: Date): NewQuestInput {
  const dueTime = time || undefined;
  if (repeat !== 'once') {
    return {
      kind: 'regular', title: title.trim(), priority: 2, xpReward: 20, dueTime,
      daysOfWeek: repeat === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : [...days].sort((a, b) => a - b),
    };
  }
  if (!dueTime) return { kind: 'side', title: title.trim(), priority: 1, xpReward: 40 };
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return {
    kind: 'side', title: title.trim(), priority: 2, xpReward: 40, dueTime,
    dueDate: dueTime > clock ? todayIso : addDaysIso(todayIso, 1),
  };
}

/** A quest whose typed words also said when, on the same terms as the short form. */
export function quickSaid(said: Pick<NewQuestInput, 'title' | 'dueTime' | 'dueDate' | 'recurrence' | 'nextDue'>, todayIso: string, now: Date): NewQuestInput {
  const { title, dueTime, dueDate, recurrence, nextDue } = said;
  if (recurrence) return { kind: 'regular', title, priority: 2, xpReward: 20, dueTime, recurrence, nextDue };
  if (dueDate) return { kind: 'side', title, priority: 2, xpReward: 40, dueTime, dueDate };
  return quickQuest({ title, repeat: 'once', days: [], time: dueTime ?? '' }, todayIso, now);
}
