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
  if ((quest.dueDate ?? undefined) !== undefined || quest.importBatch) {
    const doneBefore = quest.completedDates.some((d) => d < dateIso);
    if (doneBefore) return false;
    return !quest.dueDate || dateIso >= quest.dueDate || quest.completedDates.includes(dateIso);
  }
  return undefined;
}

/** Times that differ by day, in words: "Mon 07:00, Fri 18:00, other days 09:00". */
export function timesByDay(quest: Pick<Quest, 'dueTime' | 'dueTimeByWeekday'>): string {
  const own = [1, 2, 3, 4, 5, 6, 0].flatMap((d) => (quest.dueTimeByWeekday?.[d] ? [`${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]} ${quest.dueTimeByWeekday[d]}`] : []));
  return [...own, ...(quest.dueTime && own.length < 7 ? [`other days ${quest.dueTime}`] : [])].join(', ');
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
  return quest.dueTime || undefined; // a cleared time is stored as empty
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

/** When a listed Quest is due: `YYYY-MM-DDTHH:MM`, or just the day. What people are told, never the earlier show-from point. */
export function dueAt({ quest, dateIso }: Pick<QuestBoardItem, 'quest' | 'dateIso'>): string {
  const time = dueTimeForDate(quest, dateIso);
  return dateIso && time ? `${dateIso}T${time}` : (dateIso ?? '');
}

/** True once local time `nowLocal` (`YYYY-MM-DDTHH:MM`) reaches the show-from point. */
export function isShowing(quest: Quest, dateIso: string, nowLocal: string): boolean {
  return nowLocal.slice(0, 16) >= showFromFor(quest, dateIso);
}

/** Whether one time moved or skipped decides this day: on where it was moved to, off where it was. Undefined leaves it to the usual days. */
export function movedOnto(quest: Pick<Quest, 'dateOverrides'>, dateIso: string): boolean | undefined {
  const moves = quest.dateOverrides;
  if (!moves) return undefined;
  if (Object.values(moves).includes(dateIso)) return true;
  return moves[dateIso] ? false : undefined;
}

/**
 * Consecutive completed occurrences of a tracked recurring quest, counting back
 * from today. Today's open occurrence does not break the streak.
 */
export function questStreak(quest: Quest, todayIso: string): number {
  const { recurrence: rule } = quest;
  if (!rule) return 0;
  if (rule.afterCompletion) return afterDoneStreak(quest, todayIso);
  const done = new Set(quest.completedDates);
  let streak = 0;
  let cursor = todayIso;
  for (let i = 0; i < 3660; i += 1) {
    if (cursor < rule.anchor) break;
    const scheduled = movedOnto(quest, cursor) ?? occursOn(rule, cursor);
    if (scheduled) {
      if (done.has(cursor)) streak += 1;
      else if (cursor !== todayIso) break;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** One that repeats after it is done has no fixed days: each time has to come by when the last one said, or on the day it was moved to. */
function afterDoneStreak(quest: Quest, todayIso: string): number {
  const inTime = (done: string, next: string) => {
    const due = nextDueAfterCompletion(quest.recurrence!, done, done);
    return !due || next <= due || !!quest.dateOverrides?.[due];
  };
  const done = [...new Set(quest.completedDates)].sort();
  if (!done.length || !inTime(done.at(-1)!, todayIso)) return 0;
  let streak = 1;
  while (streak < done.length && inTime(done.at(-streak - 1)!, done.at(-streak)!)) streak += 1;
  return streak;
}

/** Days times were moved to and are still to do. A time moved away from a day it was already done on is over. */
function movedIn(quest: Quest): string[] {
  const done = quest.completedDates;
  return Object.entries(quest.dateOverrides ?? {}).flatMap(([from, to]) => (to === 'skip' || done.includes(from) || done.includes(to) ? [] : [to]));
}

/** The first time a repeat is open, none before `earliest`. `day` is where its own days carry on from; moved ones count wherever they came from. */
export function firstOpenFrom(quest: Quest, day: string | undefined, earliest: string): string | undefined {
  const { recurrence: rule, dateOverrides = {} } = quest;
  const isOpen = (on: string) => on >= earliest && !quest.completedDates.includes(on);
  let own = day;
  while (rule && own && (dateOverrides[own] || !isOpen(own))) own = nextOccurrence(rule, addDays(own, 1));
  // One that repeats after it is done has a single time to do, never one moved and one not.
  const moved = rule?.afterCompletion ? [] : movedIn(quest).filter(isOpen);
  return [...moved, ...(own ? [own] : [])].sort()[0];
}

/** One time of a repeat moved to another day, or skipped. Every other time stays where it was. */
export function withTimeMoved(quest: Quest, from: string, to: string | 'skip', todayIso: string): Quest {
  const { recurrence: rule, nextDue } = quest;
  const overrides = { ...(quest.dateOverrides ?? {}) };
  const ownDay = (day: string) => (rule ? occursOn(rule, day) : !!quest.daysOfWeek?.includes(new Date(`${day}T12:00:00Z`).getUTCDay()));
  const cameHere = (day: string) => Object.keys(overrides).filter((k) => overrides[k] === day);
  // Asked on a day it is not on, they mean the next one. With none to come, nothing moves.
  const astray = !ownDay(from) && !cameHere(from).length;
  const day = !astray ? from : rule ? (nextDue ?? from) : quest.daysOfWeek?.length ? openDates(quest, todayIso, 14)[0] : from;
  if (!day) return quest;
  const moving = cameHere(day);
  // Two can meet on one day. Before it comes, the one that was moved there moves on. On the day itself, both leave it.
  const own = !moving.length || (day === todayIso && ownDay(day) && !overrides[day]);
  for (const k of [...moving, ...(own ? [day] : [])]) {
    if (k === to) delete overrides[k];
    else overrides[k] = to;
  }
  const moved: Quest = { ...quest, dateOverrides: Object.keys(overrides).length ? overrides : undefined };
  if (!rule) return moved;
  if (rule.afterCompletion && to !== 'skip') return { ...moved, nextDue: to };
  const left = nextDue && nextDue !== day ? nextDue : firstOpenFrom(moved, ownDay(day) ? day : nextOccurrence(rule, addDays(day, 1)), day < todayIso ? todayIso : day);
  const first = [...(left ? [left] : []), ...(to === 'skip' ? [] : [to])].sort()[0];
  return { ...moved, nextDue: (first && firstOpenFrom(moved, first, first)) ?? nextDue };
}

/** Advance a recurring quest after its occurrence on `dateIso` is completed. */
export function advanceAfterCompletion(quest: Quest, dateIso: string): Quest {
  if (!quest.recurrence || !quest.nextDue || dateIso < quest.nextDue) return quest;
  const nextDue = firstOpenFrom(quest, nextDueAfterCompletion(quest.recurrence, quest.nextDue, dateIso), addDays(dateIso, 1));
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
    const next = q.recurrence.afterCompletion ? todayIso : firstOpenFrom(q, nextOccurrence(q.recurrence, todayIso), todayIso);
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
  // Doing one moves it on to its next day, so look for today or a day done ahead, not at that next day.
  return quest.recurrence ? quest.completedDates.some((d) => d >= todayIso) : quest.completedDates.length > 0;
}

/** A habit set by weekday alone: each day is its own, so one done day never finishes it. */
const isWeekdayHabit = (q: Partial<Quest>): boolean => !q.recurrence && !q.dueDate && q.kind === 'regular' && !!q.daysOfWeek?.length;

/** The date a tick on a done quest clears: its occurrence, or a one-off's latest completion. */
export function uncompletionDate(quest: Pick<Quest, 'recurrence' | 'nextDue' | 'completedDates'>, todayIso: string): string {
  return quest.recurrence && !isQuestDone(quest, todayIso) ? todayIso : ([...quest.completedDates].sort().at(-1) ?? todayIso);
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

/** CS-97: the Later list as both Quest Boards show it (frequent habits left out, unless this one was moved here). */
export function laterItems<T extends { quest: Pick<Quest, 'kind' | 'recurrence' | 'daysOfWeek' | 'dateOverrides'>; dateIso?: string }>(upcoming: readonly T[]): T[] {
  return upcoming.filter((i) => !isFrequentHabit(i.quest) || (!!i.dateIso && Object.values(i.quest.dateOverrides ?? {}).includes(i.dateIso)));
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
    const legacyToday = isWeekdayHabit(quest) && openDates(quest, today, 7).includes(today) ? today : undefined;
    const date = quest.recurrence ? quest.nextDue : (quest.dueDate ?? legacyToday);
    if (!quest.recurrence && quest.completedDates.length && (quest.dueDate || quest.importBatch)) continue;
    if (!date) {
      // Undated P1 one-offs only; main quests have their own slot and unscheduled habits stay off Do now.
      if (quest.kind === 'side' && quest.priority === 1 && !isQuestDone(quest, today)) {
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
  upcoming.sort((a, b) => dueAt(a).localeCompare(dueAt(b)) || a.quest.priority - b.quest.priority);
  return { doNow: [...doNow, ...undatedP1], upcoming };
}

/**
 * Every open Quest the phone shows nowhere else, so nothing added to the sheet can be lost: `anyTime` holds one-offs with
 * no date, newest first within a priority, and `others` holds the rest, such as far-off dates and habits on another day.
 * A step stays inside its parent while that is open. The Main Quest has its own place at the top.
 */
export function questsElsewhere(quests: readonly Quest[], shownIds: ReadonlySet<string>, todayIso: string): { anyTime: Quest[]; others: QuestBoardItem[] } {
  const isOpen = (q: Quest) => !(q.kind === 'regular' || q.recurrence ? q.completedDates.includes(todayIso) : isQuestDone(q, todayIso));
  const openParents = new Set(quests.filter(isOpen).map((q) => q.id));
  const anyTime: Quest[] = [];
  const others: QuestBoardItem[] = [];
  for (const quest of [...quests].reverse()) {
    if (shownIds.has(quest.id) || !isOpen(quest) || quest.id === 'main-quest' || (quest.parentId && openParents.has(quest.parentId))) continue;
    if (!quest.recurrence && !quest.dueDate && quest.kind !== 'regular') anyTime.push(quest);
    else others.push({ quest, dateIso: quest.recurrence ? quest.nextDue : (quest.dueDate ?? openDates(quest, todayIso, 7)[0]), overdue: false });
  }
  anyTime.sort((a, b) => a.priority - b.priority);
  others.sort((a, b) => (a.dateIso ?? '9999').localeCompare(b.dateIso ?? '9999') || a.quest.title.localeCompare(b.quest.title));
  return { anyTime, others };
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
    const on = dateOverrides[day] ?? day;
    if (on !== 'skip' && on >= todayIso && on <= last && !quest.completedDates.includes(on)) out.add(on);
  }
  if (repeats) for (const on of movedIn(quest)) if (on >= todayIso && on <= last) out.add(on);
  return [...out].sort();
}

/** The day a tick on a row in Now is for: today, or its own day when one due just after midnight shows the evening before. */
export const tickDay = (occurrenceIso: string | undefined, todayIso: string): string => (occurrenceIso && occurrenceIso > todayIso ? occurrenceIso : todayIso);

/** Timed Quests remind by default; only an explicit mute turns it off (CS-108). */
export const remindsFor = (q: { notifyReminder?: boolean }): boolean => q.notifyReminder !== false;
