import { useEffect, useState } from 'react';
import { OPEN_WORKOUT_EVENT, type OpenWorkout } from '../../domain/workout';
import { takeWorkoutRequest } from '../../adapters/notify';
import { WorkoutView, type WorkoutViewProps } from './WorkoutView';
import './workout.css';

/** Mounts the full-screen workout view; quests open it with OPEN_WORKOUT_EVENT. */
export function WorkoutHost({ onFinished }: Pick<WorkoutViewProps, 'onFinished'>) {
  const [open, setOpen] = useState(false);
  const [build, setBuild] = useState<OpenWorkout | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      takeWorkoutRequest();
      setBuild((e as CustomEvent<OpenWorkout | null>).detail?.build ? (e as CustomEvent<OpenWorkout>).detail : null);
      setOpen(true);
    };
    if (takeWorkoutRequest()) setOpen(true);
    window.addEventListener(OPEN_WORKOUT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_WORKOUT_EVENT, onOpen);
  }, []);

  return <WorkoutView open={open} build={build} onClose={() => setOpen(false)} onFinished={onFinished} />;
}
