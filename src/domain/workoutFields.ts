import { EXERCISES } from './exerciseLibrary';
import { exerciseSlug, sectionOf, type RoutineExercise, type WorkoutEntry } from './workout';

type Logged = { weight?: string; reps?: string; note?: string } | null | undefined;

export interface LogFields {
  /** What the count is a count of. It is always kept in `reps`, so older logs still read right. */
  amount: 'Reps' | 'Seconds' | 'Minutes' | 'Distance';
  /** Boxes to show before anyone asks for more. */
  showAmount: boolean;
  showWeight: boolean;
  /** Something is already written in a box that would be folded away, so none are. */
  startsOpen: boolean;
}

const has = (s: string | undefined) => !!s?.trim();

function amountOf(name: string, dose = ''): LogFields['amount'] {
  if (/\b(\d+ ?s|secs?|seconds?)\b/i.test(dose)) return 'Seconds';
  if (/\b(mins?|minutes?)\b/i.test(dose)) return 'Minutes';
  if (/\d ?(m|km|k|metres?|meters?|miles?|yards?)\b/i.test(dose)) return 'Distance';
  if (has(dose)) return 'Reps';
  if (/\b(plank|wall sit|holds?|hang|carry|farmer)/i.test(name)) return 'Seconds';
  return /\b(run|running|jog|jogging|walk|cycling|bike|swim|swimming|rowing machine|treadmill)\b/i.test(name) ? 'Minutes' : 'Reps';
}

/** Which boxes one exercise needs while logging. The rest wait behind "Add details". */
export function logFields(entry: WorkoutEntry, exercise: RoutineExercise | undefined, last: Logged): LogFields {
  const main = sectionOf(entry) === 'main';
  const known = EXERCISES.find((e) => exerciseSlug(e.name) === exerciseSlug(entry.name));
  const amount = amountOf(entry.name, exercise?.dose ?? known?.dose);
  const weighed = [entry.weight, exercise?.weight, exercise?.nextWeight, last?.weight].some(has);
  // One of their own says nothing about weight, so it is asked for until they have logged it without.
  const mayWeigh = known ? known.needs.length > 0 && known.needs.every((set) => set.some((e) => ['gym', 'dumbbells', 'kettlebell', 'barbell'].includes(e))) : amount === 'Reps' && !last;
  return {
    amount,
    showAmount: main,
    showWeight: main && (weighed || mayWeigh),
    startsOpen: has(entry.note) || (!main && (has(entry.weight) || has(entry.reps))),
  };
}
