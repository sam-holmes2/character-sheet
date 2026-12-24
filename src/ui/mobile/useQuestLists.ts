import { useEffect, useState } from 'react';
import { dueTimeForDate, laterItems, questsElsewhere, splitDoNowUpcoming, type QuestBoardItem } from '../../domain/questSchedule';
import type { Quest } from '../../domain/types';
import { isStrengthQuest } from '../../domain/workout';
import { workoutGuidance } from '../workoutGuidance';
import { useSheetStore } from '../../state/useSheetStore';
import { sortBoardItems } from '../../domain/questDue';
import { dayGone, fromDay, getDueCountdown, getQuestWhyLine } from '../workbench/QuestBoard';

export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export interface QuestLists {
  now: QuestBoardItem[];
  later: QuestBoardItem[];
  /** One-offs with no date. */
  anyTime: Quest[];
  /** Every other open Quest: far-off dates, and habits on another day. */
  others: QuestBoardItem[];
  doneToday: Quest[];
  canStart: (quest: Quest) => boolean;
  workoutDue: Quest | null;
  title: (q: Quest) => string;
  why: (q: Quest) => string | null;
  /** Pass the day the row is for, when it has one. */
  countdown: (q: Quest, dateIso?: string) => ReturnType<typeof getDueCountdown>;
}

/** Same Now / Later split as the desktop board, worded the same way. */
export function useQuestLists(): QuestLists {
  const { sheet, todayIso } = useSheetStore();
  const now = useNow();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const split = splitDoNowUpcoming(sheet.quests, `${todayIso}T${hhmm}`);
  // Same priority order as the desktop board's default.
  const doNow = sortBoardItems(split.doNow, 'priority');
  // Later shows its dates down the side, so it reads in date order.
  const upcoming = sortBoardItems(split.upcoming, 'dayOrder');
  const later = laterItems(upcoming);
  const doneToday = sheet.quests.filter((q) => q.completedDates.includes(todayIso));
  const elsewhere = questsElsewhere(sheet.quests, new Set([...doNow, ...later].map((i) => i.quest.id).concat(doneToday.map((q) => q.id))), todayIso);
  const lift = workoutGuidance(sheet.quests, sheet.workoutLog, sheet.workoutPlan, todayIso);
  return {
    now: doNow,
    later,
    ...elsewhere,
    doneToday,
    canStart: lift.canStart,
    workoutDue: doNow.find((i) => lift.canStart(i.quest))?.quest ?? null,
    title: lift.titleFor,
    why: (q) => (isStrengthQuest(q) ? lift.why : getQuestWhyLine(q)),
    countdown: (q, dateIso) => (dayGone(q, todayIso) ? fromDay(q.dueDate!) : getDueCountdown(dueTimeForDate(q, dateIso ?? todayIso), now, true, dateIso)),
  };
}
