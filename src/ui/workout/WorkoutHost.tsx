import { useEffect, useState } from 'react';
import { OPEN_WORKOUT_EVENT, trainingNudge } from '../../domain/workout';
import { useSheetStore } from '../../state/useSheetStore';
import { WorkoutView } from './WorkoutView';
import './workout.css';

/** Mounts the full-screen workout view; quests open it with OPEN_WORKOUT_EVENT. */
export function WorkoutHost() {
  const { sheet, todayIso } = useSheetStore();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_WORKOUT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_WORKOUT_EVENT, onOpen);
  }, []);

  const nextDay = trainingNudge(sheet.quests, sheet.workoutLog, sheet.workoutPlan, todayIso).nextDay;
  return <WorkoutView open={open} initialDay={nextDay} onClose={() => setOpen(false)} />;
}
