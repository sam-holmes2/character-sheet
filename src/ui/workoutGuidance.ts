import type { Quest } from '../domain/types';
import { isWorkoutDone, isStrengthQuest, isWorkoutQuest, openSession, trainingNudge, workoutQuestDisplay } from '../domain/workout';

/** The weekly target only retires the strength prompt. Mobility and an open lift stay available. */
export function workoutGuidance(...args: Parameters<typeof workoutQuestDisplay>) {
  const [, log, , today] = args;
  const display = workoutQuestDisplay(...args);
  const { liftsDone, liftsTarget } = trainingNudge(...args);
  const complete = liftsDone >= liftsTarget && !openSession(log, today);
  const finishedToday = log?.some(s => s.date === today && isWorkoutDone(s));
  const title = complete && !finishedToday ? 'Lifting done for the week' : display.title;
  const own = (quest: Quest) => !isStrengthQuest(quest) || (!display.named && !complete);
  return {
    ...display,
    title,
    /** How a Quest reads: the workout it stands for, or its own words when there is none to name. */
    titleFor: (quest: Quest) => (own(quest) ? quest.title : title),
    nextTitleFor: (quest: Quest) => (own(quest) ? quest.title : display.nextTitle),
    canStart: (quest: Quest) => isWorkoutQuest(quest) && !(complete && isStrengthQuest(quest)),
  };
}
