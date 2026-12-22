import { useEffect, useState } from 'react';
import { dueTimeForDate, laterItems, splitDoNowUpcoming, type QuestBoardItem } from '../../domain/questSchedule';
import type { Quest } from '../../domain/types';
import { isStrengthQuest } from '../../domain/workout';
import { workoutGuidance } from '../workoutGuidance';
import { useSheetStore } from '../../state/useSheetStore';
import { sortBoardItems } from '../../domain/questDue';
import { getDueCountdown } from '../workbench/QuestBoard';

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
  doneToday: Quest[];
  canStart: (quest: Quest) => boolean;
  workoutDue: Quest | null;
  title: (q: Quest) => string;
  why: (q: Quest) => string | null;
  countdown: (q: Quest) => ReturnType<typeof getDueCountdown>;
}

/** Same Now / Later split as the desktop board, worded the same way. */
export function useQuestLists(): QuestLists {
  const { sheet, todayIso } = useSheetStore();
  const now = useNow();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const split = splitDoNowUpcoming(sheet.quests, `${todayIso}T${hhmm}`);
  // Same priority order as the desktop board's default.
  const doNow = sortBoardItems(split.doNow, 'priority');
  const upcoming = sortBoardItems(split.upcoming, 'priority');
  const lift = workoutGuidance(sheet.quests, sheet.workoutLog, sheet.workoutPlan, todayIso);
  return {
    now: doNow,
    later: laterItems(upcoming),
    doneToday: sheet.quests.filter((q) => q.completedDates.includes(todayIso)),
    canStart: lift.canStart,
    workoutDue: doNow.find((i) => lift.canStart(i.quest))?.quest ?? null,
    title: (q) => (isStrengthQuest(q) ? lift.title : q.title),
    why: (q) => (isStrengthQuest(q) ? lift.why : q.why?.trim() || null),
    countdown: (q) => getDueCountdown(dueTimeForDate(q, todayIso), now, true),
  };
}
