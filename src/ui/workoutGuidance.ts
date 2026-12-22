import type { Quest } from '../domain/types';
import { isStrengthQuest, isWorkoutQuest, openSession, trainingNudge, workoutQuestDisplay } from '../domain/workout';

/** The weekly target only retires the strength prompt. Mobility and an open lift stay available. */
export function workoutGuidance(...args: Parameters<typeof workoutQuestDisplay>) {
  const [, log, , today] = args;
  const display = workoutQuestDisplay(...args);
  const { liftsDone, liftsTarget } = trainingNudge(...args);
  const complete = liftsDone >= liftsTarget && !openSession(log, today);
  const finishedToday = log?.some(s => s.date === today && s.finishedAt);
  return {
    ...display,
    title: complete && !finishedToday ? 'Lifting done for the week' : display.title,
    canStart: (quest: Quest) => isWorkoutQuest(quest) && !(complete && isStrengthQuest(quest)),
  };
}
