/**
 * CS-269: one workout logged as two. The joined log replaces the pieces everywhere it is counted, and carries
 * them untouched in `parts`, so nothing a person wrote is lost and they can be separated again.
 */
import { loadOf } from './trainingStats';
import type { SheetOperation } from './types';
import { isRecordedEntry, isStandalone, type WorkoutEntry, type WorkoutPart, type WorkoutSession } from './workout';

const HOUR = 3_600_000;
/** Pieces of one workout start within this long of each other, across midnight or not. */
export const SAME_WORKOUT_MS = 12 * HOUR;
/** Older than this, a leftover is history rather than something to tidy up. */
const RECENT_MS = 14 * 24 * HOUR;

const at = (s: Pick<WorkoutSession, 'startedAt'>) => Date.parse(s.startedAt);
const oldestFirst = (a: WorkoutSession, b: WorkoutSession) => at(a) - at(b);
export const hasSomething = (s: WorkoutSession) => s.entries.some(isRecordedEntry) || !!s.note?.trim();
const recent = (s: WorkoutSession, now: number) => now - at(s) < RECENT_MS;

/** Logs of the same workout close enough together to be one, oldest first. Different workouts are never put together. */
export function splitWorkouts(log: readonly WorkoutSession[] | undefined, now: number): WorkoutSession[][] {
  const groups: WorkoutSession[][] = [];
  for (const s of [...(log ?? [])].filter((x) => !isStandalone(x.workoutId) && hasSomething(x) && recent(x, now)).sort(oldestFirst)) {
    const near = [...groups].reverse().find((g) => (g[0]!.workoutId ?? g[0]!.day) === (s.workoutId ?? s.day));
    if (near && !s.keptApart && at(s) - at(near.at(-1)!) < SAME_WORKOUT_MS) near.push(s);
    else groups.push([s]);
  }
  return groups.filter((g) => g.length > 1);
}

/** Logged work nobody finished, that opening Workout would not carry on by itself. Newest first. */
export function unfinishedWorkouts(log: readonly WorkoutSession[] | undefined, openId: string | undefined, now: number): WorkoutSession[] {
  return [...(log ?? [])].filter((s) => !s.finishedAt && s.id !== openId && hasSomething(s) && recent(s, now)).sort(oldestFirst).reverse();
}

const distinct = (values: (string | undefined)[]) => [...new Set(values.map((v) => v?.trim()).filter((v): v is string => !!v))];

export interface JoinedWorkout {
  session: WorkoutSession;
  /** Exercises with a result in more than one piece. Everything written is kept, but someone should look. */
  check: string[];
}

/** One log from several. `goingOn` keeps it open, for a workout still being done. */
export function joinWorkouts(pieces: readonly WorkoutSession[], goingOn = false): JoinedWorkout {
  const sorted = [...pieces].sort(oldestFirst);
  const first = sorted[0]!;
  const check: string[] = [];
  const keys = [...new Set(sorted.flatMap((s) => s.entries.map((e) => e.key)))];
  const entries = keys.map((key): WorkoutEntry => {
    const all = sorted.flatMap((s) => s.entries.filter((e) => e.key === key));
    const logged = all.filter(isRecordedEntry);
    if (logged.length < 2) return logged[0] ?? all[0]!;
    // A tick in both is no clash. A result in both may be more sets, or the same ones written twice.
    if (logged.filter((e) => e.reps?.trim() || e.note?.trim() || e.weightEdited).length > 1) check.push(key);
    // Heaviest first, because the first number is the one Stats reads.
    const typed = logged.filter((e) => e.weightEdited || e.reps?.trim());
    const weight = distinct((typed.length ? typed : logged).map((e) => e.weight)).sort((a, b) => (loadOf(b) ?? 0) - (loadOf(a) ?? 0)).join(', ');
    const reps = distinct(logged.map((e) => e.reps)).join(', ');
    const note = distinct(logged.map((e) => e.note)).join('\n');
    return {
      key, name: logged.at(-1)!.name, section: logged[0]!.section, ...(logged[0]!.finisher ? { finisher: true } : {}),
      done: logged.some((e) => e.done),
      ...(logged.some((e) => e.weightEdited) ? { weightEdited: true } : {}),
      ...(weight ? { weight } : {}), ...(reps ? { reps } : {}), ...(note ? { note } : {}),
    };
  });
  const finishedAt = goingOn ? undefined : distinct(sorted.map((s) => s.finishedAt)).sort().at(-1);
  const note = distinct(sorted.map((s) => s.note)).join('\n');
  const name = [...sorted].reverse().find((s) => s.workoutName)?.workoutName;
  return {
    check,
    session: {
      id: first.id, day: first.day,
      ...(first.workoutId ? { workoutId: first.workoutId } : {}),
      ...(name ? { workoutName: name } : {}),
      date: first.date, startedAt: first.startedAt,
      ...(finishedAt ? { finishedAt } : {}),
      entries,
      ...(note ? { note } : {}),
      parts: sorted.flatMap(piecesOf),
    },
  };
}

/** What to keep of a log inside a joined one: itself, or its own pieces when it was joined before. */
function piecesOf(s: WorkoutSession): WorkoutPart[] {
  if (s.parts?.length) return s.parts;
  const { parts: _, ...whole } = s;
  return [whole];
}

/** True while every piece is still exactly as it was when the preview was made. */
export function samePieces(log: readonly WorkoutSession[] | undefined, pieces: readonly WorkoutSession[]): boolean {
  return pieces.every((p) => JSON.stringify(log?.find((s) => s.id === p.id)) === JSON.stringify(p));
}

/** Saves the joined log and takes the other pieces out of the list. Null when a piece has changed since. */
export function joinOps(log: readonly WorkoutSession[] | undefined, pieces: readonly WorkoutSession[], joined: WorkoutSession): SheetOperation[] | null {
  if (pieces.length < 2 || !samePieces(log, pieces)) return null;
  return [
    { type: 'saveWorkout', session: joined },
    ...pieces.filter((p) => p.id !== joined.id).map((p): SheetOperation => ({ type: 'discardWorkout', sessionId: p.id })),
  ];
}

/**
 * Puts the pieces back and stops offering to join them. Anything added or changed since they were joined goes
 * on the last one, so nothing is lost.
 */
export function separateOps(joined: WorkoutSession): SheetOperation[] {
  const parts = joined.parts ?? [];
  const last = parts.at(-1);
  if (!last) return [];
  const plain = joinWorkouts(parts).session;
  const changed = joined.entries.filter((e) => isRecordedEntry(e) && JSON.stringify(e) !== JSON.stringify(plain.entries.find((x) => x.key === e.key)));
  const had = new Set(last.entries.map((e) => e.key));
  const finishedAt = last.finishedAt ?? (plain.finishedAt === joined.finishedAt ? undefined : joined.finishedAt);
  const kept: WorkoutPart = {
    ...last,
    entries: [...last.entries.map((e) => changed.find((x) => x.key === e.key) ?? e), ...changed.filter((e) => !had.has(e.key))],
    ...(joined.note?.trim() && joined.note !== plain.note ? { note: joined.note } : {}),
    ...(finishedAt ? { finishedAt } : {}),
  };
  return [...parts.slice(0, -1), kept].map((session) => ({ type: 'saveWorkout', session: { ...session, keptApart: true } }));
}

/** Leaves them as they are, and stops offering. */
export function keepApartOps(pieces: readonly WorkoutSession[]): SheetOperation[] {
  return pieces.map((session) => ({ type: 'saveWorkout', session: { ...session, keptApart: true } }));
}

/** Joined logs recent enough to look back at, newest first. */
export const joinedWorkouts = (log: readonly WorkoutSession[] | undefined, now: number): WorkoutSession[] =>
  [...(log ?? [])].filter((s) => !!s.parts?.length && recent(s, now)).sort(oldestFirst).reverse();
