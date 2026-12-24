import { dayOf } from './localDay';
import type { Quest, SheetV2 } from './types';

const DAY = 86_400_000;
/** A shorter gap is an ordinary quiet week. */
export const AWAY_DAYS = 14;

/** The last day anything was done or checked in, or null on a sheet nobody has used. */
export function lastActiveDay(sheet: Pick<SheetV2, 'xpLog' | 'checkInHistory' | 'lastCheckInAt'>): string | null {
  const days = [...sheet.xpLog.map((x) => x.date), ...sheet.checkInHistory.map((c) => c.date), sheet.lastCheckInAt ?? '']
    .map(dayOf)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return days.reduce<string | null>((a, b) => (a && a >= b ? a : b), null);
}

/** Back after a long gap: the day they were last here, so closing the line lasts until the next gap. */
export function awaySince(sheet: Parameters<typeof lastActiveDay>[0], todayIso: string): string | null {
  const last = lastActiveDay(sheet);
  if (!last) return null;
  return Date.parse(todayIso) - Date.parse(last) >= AWAY_DAYS * DAY ? last : null;
}

/**
 * What "Set old Quests aside" moves to the Quest bin: one-off Quests whose day has passed. Habits already roll on to
 * their next day, and the Main Quest, undated Quests and anything with a step still to come stay.
 */
export function oldQuests(quests: readonly Quest[], todayIso: string): Quest[] {
  const passed = (q: Quest) => !!q.dueDate && q.dueDate < todayIso;
  return quests.filter((q) =>
    passed(q) && !q.recurrence && !q.parentId && q.kind !== 'main' && q.completedDates.length === 0
    && quests.every((child) => child.parentId !== q.id || passed(child)));
}
