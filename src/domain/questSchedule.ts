/**
 * CS-28 / CS-29 quest timing: when a quest is scheduled, when it starts
 * showing, its habit streak, and rolling missed recurring quests forward.
 */
import { addDays, nextDueAfterCompletion, nextOccurrence, occursOn } from './recurrence';
import type { Quest, SheetV2 } from './types';

/**
 * Scheduling for CS-28 quests (those with `recurrence`, `nextDue` or `dueDate`).
 * Returns undefined for legacy quests so the old weekday logic still applies.
 */
export function isCs28QuestScheduledOn(quest: Quest, dateIso: string): boolean | undefined {
  if (quest.recurrence && quest.nextDue) {
    if (dateIso === quest.nextDue) return true;
    if (dateIso < quest.nextDue || quest.recurrence.afterCompletion) {
      return quest.completedDates.includes(dateIso);
    }
    return occursOn(quest.recurrence, dateIso);
  }
  if (quest.dueDate !== undefined || quest.importBatch) {
    const doneBefore = quest.completedDates.some((d) => d < dateIso);
    if (doneBefore) return false;
    return !quest.dueDate || dateIso >= quest.dueDate || quest.completedDates.includes(dateIso);
  }
  return undefined;
}

/** Effective `HH:MM` due time for a quest on `dateIso`, checking `dueTimeByWeekday` before `dueTime`. */
export function dueTimeForDate(
  quest: Pick<Quest, 'dueTime' | 'dueTimeByWeekday'>,
  dateIso?: string,
): string | undefined {
  if (dateIso && quest.dueTimeByWeekday) {
    const weekday = new Date(`${dateIso}T12:00:00Z`).getUTCDay();
    const override = quest.dueTimeByWeekday[weekday];
    if (override) return override;
  }
  return quest.dueTime;
}

/** Claude's default lead time: 90 min for timed quests, from midnight otherwise. */
export function defaultLeadMinutes(
  quest: Pick<Quest, 'dueTime' | 'dueTimeByWeekday'>,
  dateIso?: string,
): number {
  return dueTimeForDate(quest, dateIso) ? 90 : 0;
}

/** Local `YYYY-MM-DDTHH:MM` from which the occurrence on `dateIso` shows in `Do now`. */
export function showFromFor(quest: Quest, dateIso: string): string {
  const [h, m] = (dueTimeForDate(quest, dateIso) ?? '00:00').split(':').map(Number);
  const lead = quest.leadMinutes ?? defaultLeadMinutes(quest, dateIso);
  const total = h * 60 + m - lead;
  const dayShift = Math.floor(total / 1440);
  const mins = ((total % 1440) + 1440) % 1440;
  const day = addDays(dateIso, dayShift);
  return `${day}T${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/** True once local time `nowLocal` (`YYYY-MM-DDTHH:MM`) reaches the show-from point. */
export function isShowing(quest: Quest, dateIso: string, nowLocal: string): boolean {
  return nowLocal.slice(0, 16) >= showFromFor(quest, dateIso);
}

/**
 * Consecutive completed occurrences of a tracked recurring quest, counting back
 * from today. Today's open occurrence does not break the streak.
 */
export function questStreak(quest: Quest, todayIso: string): number {
  if (!quest.recurrence) return 0;
  const done = new Set(quest.completedDates);
  let streak = 0;
  let cursor = todayIso;
  for (let i = 0; i < 3660; i += 1) {
    if (cursor < quest.recurrence.anchor) break;
    const scheduled = quest.recurrence.afterCompletion ? done.has(cursor) : occursOn(quest.recurrence, cursor);
    if (scheduled) {
      if (done.has(cursor)) streak += 1;
      else if (cursor !== todayIso) break;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** Advance a recurring quest after its occurrence on `dateIso` is completed. */
export function advanceAfterCompletion(quest: Quest, dateIso: string): Quest {
  if (!quest.recurrence || !quest.nextDue || dateIso < quest.nextDue) return quest;
  const nextDue = nextDueAfterCompletion(quest.recurrence, quest.nextDue, dateIso);
  return {
    ...quest,
    nextDue: nextDue ?? quest.nextDue,
    steps: quest.steps?.map((s) => ({ ...s, done: false })),
  };
}

/**
 * A missed recurring quest logs `Didn't do` on its due date and rolls to its
 * next date on or after today, so there is no overdue pile.
 */
export function rollForwardMissedQuests(
  sheet: SheetV2,
  todayIso: string,
): { sheet: SheetV2; rolled: string[] } {
  const rolled: string[] = [];
  const quests = sheet.quests.map((q) => {
    if (!q.recurrence || !q.nextDue || q.nextDue >= todayIso) return q;
    if (q.completedDates.includes(q.nextDue)) return advanceAfterCompletion(q, q.nextDue);
    const next = q.recurrence.afterCompletion ? todayIso : nextOccurrence(q.recurrence, todayIso);
    rolled.push(q.id);
    return {
      ...q,
      completionStatus: { ...(q.completionStatus ?? {}), [q.nextDue]: 'missed' as const },
      nextDue: next ?? q.nextDue,
      steps: q.steps?.map((s) => ({ ...s, done: false })),
    };
  });
  return rolled.length ? { sheet: { ...sheet, quests }, rolled } : { sheet, rolled };
}

export interface QuestBoardItem {
  quest: Quest;
  /** The occurrence this row is for (`YYYY-MM-DD`), or undefined for undated quests. */
  dateIso?: string;
  showFrom?: string;
  overdue: boolean;
}

/**
 * The date a "complete it now" tick records. A recurring quest completes its next open
 * occurrence (even one still in the future), so it advances; ticking it on today would leave
 * it stuck where it was. Anything else completes today, which takes a one-off off the board.
 */
/** A one-off counts as done once it has any completion; a recurring quest only for the date asked. */
export function isQuestDone(quest: Pick<Quest, 'recurrence' | 'nextDue' | 'completedDates'> & Partial<Pick<Quest, 'kind' | 'daysOfWeek' | 'dueDate'>>, todayIso: string): boolean {
  if (isWeekdayHabit(quest)) return quest.completedDates.includes(todayIso);
  return quest.recurrence ? quest.completedDates.includes(completionDate(quest, todayIso)) : quest.completedDates.length > 0;
}

/** A habit set by weekday alone: each day is its own, so one done day never finishes it. */
const isWeekdayHabit = (q: Partial<Quest>): boolean => !q.recurrence && !q.dueDate && q.kind === 'regular' && !!q.daysOfWeek?.length;

/** The date a tick on a done quest clears: its occurrence, or a one-off's latest completion. */
export function uncompletionDate(quest: Pick<Quest, 'recurrence' | 'nextDue' | 'completedDates'>, todayIso: string): string {
  return quest.recurrence ? completionDate(quest, todayIso) : (quest.completedDates.at(-1) ?? todayIso);
}

export function completionDate(quest: Pick<Quest, 'recurrence' | 'nextDue'>, todayIso: string): string {
  return quest.recurrence && quest.nextDue && quest.nextDue > todayIso ? quest.nextDue : todayIso;
}

/**
 * CS-97: a habit that repeats more often than weekly (daily mobility, Sport three days a
 * week, shave every 5 days). It shows in Now on its day and on the Tomorrow view, but
 * never in Later, where it would crowd out the one-offs and weekly-or-rarer chores.
 */
export function isFrequentHabit(quest: Pick<Quest, 'kind' | 'recurrence' | 'daysOfWeek'>): boolean {
  const r = quest.recurrence;
  if (r) {
    if (r.freq === 'daily') return r.interval < 7;
    if (r.freq === 'weekly') return r.interval === 1 && (r.weekdays?.length ?? 1) > 1;
    return false;
  }
  return quest.kind === 'regular' && (quest.daysOfWeek?.length ?? 0) > 1;
}

/** CS-97: the Later list as both Quest Boards show it (frequent habits left out). */
export function laterItems<T extends { quest: Pick<Quest, 'kind' | 'recurrence' | 'daysOfWeek'> }>(upcoming: readonly T[]): T[] {
  return upcoming.filter((i) => !isFrequentHabit(i.quest));
}

/**
 * CS-29: split open quests into `Do now` (past their show-from time: due today or
 * overdue first by time, then undated P1s) and `Upcoming` (not showing yet, soonest
 * first, within `horizonDays`). `nowLocal` is local `YYYY-MM-DDTHH:MM`.
 */
export function splitDoNowUpcoming(
  quests: readonly Quest[],
  nowLocal: string,
  horizonDays = 14,
): { doNow: QuestBoardItem[]; upcoming: QuestBoardItem[] } {
  const today = nowLocal.slice(0, 10);
  const horizon = addDays(today, horizonDays);
  const doNow: QuestBoardItem[] = [];
  const undatedP1: QuestBoardItem[] = [];
  const upcoming: QuestBoardItem[] = [];

  for (const quest of quests) {
    if (quest.parentId) continue;
    const legacyToday =
      !quest.recurrence && !quest.dueDate && quest.kind === 'regular' && quest.daysOfWeek?.length &&
      quest.daysOfWeek.includes(new Date(`${today}T12:00:00Z`).getUTCDay())
        ? today
        : undefined;
    const date = quest.recurrence ? quest.nextDue : (quest.dueDate ?? legacyToday);
    if (!quest.recurrence && quest.completedDates.length && (quest.dueDate || quest.importBatch)) continue;
    if (!date) {
      // Undated P1 one-offs only; main quests have their own slot and unscheduled habits stay off Do now.
      if (quest.kind === 'side' && quest.priority === 1 && !quest.completedDates.includes(today)) {
        undatedP1.push({ quest, overdue: false });
      }
      continue;
    }
    if (quest.completedDates.includes(date)) continue;
    const showFrom = showFromFor(quest, date);
    const item: QuestBoardItem = { quest, dateIso: date, showFrom, overdue: date < today };
    if (nowLocal.slice(0, 16) >= showFrom) doNow.push(item);
    else if (date <= horizon) upcoming.push(item);
  }

  const due = (i: QuestBoardItem) => `${i.dateIso}T${dueTimeForDate(i.quest, i.dateIso) ?? '99:99'}`;
  doNow.sort((a, b) => due(a).localeCompare(due(b)) || a.quest.priority - b.quest.priority);
  undatedP1.sort((a, b) => a.quest.title.localeCompare(b.quest.title));
  upcoming.sort((a, b) => (a.showFrom ?? '').localeCompare(b.showFrom ?? '') || a.quest.priority - b.quest.priority);
  return { doNow: [...doNow, ...undatedP1], upcoming };
}

/** The days a quest is open from today, up to `days` ahead, with moved and skipped days applied. */
export function openDates(quest: Quest, todayIso: string, days: number): string[] {
  const out = new Set<string>();
  const { recurrence: rule, nextDue, dateOverrides = {} } = quest;
  const repeats = !!rule || isWeekdayHabit(quest);
  if (!repeats && quest.completedDates.length) return [];
  const planned = (day: string): boolean => {
    if (!rule) return quest.dueDate ? day === quest.dueDate : repeats && quest.daysOfWeek!.includes(new Date(`${day}T12:00:00Z`).getUTCDay());
    if (!nextDue || day < nextDue) return false;
    return day === nextDue || (!rule.afterCompletion && occursOn(rule, day));
  };
  const last = addDays(todayIso, days);
  // Start a little early: a day that has passed may have been moved to one still to come.
  for (let day = addDays(todayIso, -days); day <= last; day = addDays(day, 1)) {
    if (!planned(day) || quest.completedDates.includes(day)) continue;
    let on = day;
    for (let hops = 0; dateOverrides[on] && hops < 30; hops += 1) on = dateOverrides[on];
    if (on !== 'skip' && on >= todayIso && on <= last && !quest.completedDates.includes(on)) out.add(on);
  }
  return [...out].sort();
}

/** Timed Quests remind by default; only an explicit mute turns it off (CS-108). */
export const remindsFor = (q: { notifyReminder?: boolean }): boolean => q.notifyReminder !== false;
