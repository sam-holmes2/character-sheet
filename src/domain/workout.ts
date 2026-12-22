import { extraSport, sportName, targetKey } from './sportSettings.ts';
/**
 * CS-51 Workout mode. The exercise list lives in quest steps (imported from Todoist as
 * `pull workout: Cable row`, `mobility routine: Ankle circles`...), so the user edits it in the quest
 * pop-out and nothing is duplicated. A session is warm-up (mobility routine), the day's
 * lift (push or pull), then cooldown (flexibility routine). Each logged session keeps per
 * exercise: done, weight, optional reps and a free-text note ("make the reps count").
 * A PT review (the `pt-review` skill) reads the log and writes `targets` and `cues` back.
 */
import type { Quest } from './types';

export const WORKOUT_DAYS = ['pull', 'push'] as const;
export type WorkoutDay = (typeof WORKOUT_DAYS)[number];
export type WorkoutSection = 'warmup' | 'main' | 'cooldown';

export const SECTION_META: Record<WorkoutSection, { label: string; hint: string }> = {
  warmup: { label: 'Warm-up', hint: 'Mobility' },
  main: { label: 'Workout', hint: 'Strict form, make the reps count' },
  cooldown: { label: 'Cooldown', hint: 'Flexibility' },
};

export interface WorkoutEntry {
  key: string;
  name: string;
  section: WorkoutSection;
  done: boolean;
  weightEdited?: boolean;
  /** Free text such as `24kg` or `17kg x2`. */
  weight?: string;
  reps?: string;
  note?: string;
}

export interface WorkoutSession {
  id: string;
  day: WorkoutDay;
  /** Local `YYYY-MM-DD`. */
  date: string;
  startedAt: string;
  finishedAt?: string;
  entries: WorkoutEntry[];
  note?: string;
}

/** One exercise in an editable routine. `key` stays fixed on rename so history carries over. */
export interface RoutineExercise {
  key: string;
  name: string;
  /** Default weight shown until a session logs one, e.g. `24kg`. */
  weight?: string;
  cue?: string;
  nextWeight?: string;
  nextReps?: string;
  nextNote?: string;
}

export const ROUTINE_IDS = ['warmup', 'pull', 'push', 'cooldown'] as const;
export type RoutineId = (typeof ROUTINE_IDS)[number];
export type WorkoutRoutines = Record<RoutineId, RoutineExercise[]>;

export interface WorkoutPlan {
  /** Editable routines; once set they replace the quest-step routines. */
  routines?: WorkoutRoutines;
  /** Short form cue per exercise key; overrides the built-in cue. */
  cues?: Record<string, string>;
  /** What to aim for next time per exercise key, written by the PT review. */
  targets?: Record<string, string>;
  /** One-paragraph summary from the last PT review, shown at the top of the session. */
  reviewNote?: string;
  reviewedAt?: string;
  /** Weekly targets the nudge works to (2 lifts, optional sport). */
  liftsPerWeek?: number;
  sportPerWeek?: number;
  /** What each training day is called on this sheet; defaults to Pull and Push. */
  dayNames?: Partial<Record<WorkoutDay, string>>;
}

/** A training day's name on this sheet. */
export function workoutDayName(plan: WorkoutPlan | undefined, day: WorkoutDay): string {
  return plan?.dayNames?.[day] ?? (day === 'pull' ? 'Pull' : 'Push');
}

export interface PlanExercise {
  key: string;
  name: string;
  section: WorkoutSection;
  /** Weight written in the step text, used until a session logs one. */
  stepWeight?: string;
  nextWeight?: string;
  cue?: string;
  target?: string;
}

const ROUTINE_RE = /^\s*(pull workout|push workout|mobility routine|flexibility routine)\s*:\s*(.+)$/i;
const WEIGHT_RE = /\s(\d+(?:\.\d+)?)\s*(kg)?(\s*x\s*2)?(?=\s*(\(|$))/i;

/** Built-in minimal cues; one line each, readable from across the room. */
export const DEFAULT_CUES: Record<string, string> = {
  'pull:pull-up': 'Dead hang start, chest to bar, slow down',
  'pull:chin-up': 'Full hang, elbows to ribs, 3s lower',
  'pull:cable-lift': 'Ribs down, soft elbows, feel the lats stretch',
  'pull:db-high-pull': 'Lead with elbows, wrists below elbows',
  'pull:lannister-side-bend': 'Slow, no twisting, squeeze the obliques',
  'pull:db-row': 'Flat back, pull to the hip, pause at top',
  'pull:db-curl-isolation': 'Elbows pinned, no swing, slow lower',
  'pull:y-raise': 'Thumbs up, shoulders down, light and strict',
  'pull:single-leg-rdl': 'Hips square, long spine, hinge not squat',
  'pull:back-extension': 'Hinge at hips, squeeze glutes at top',
  'push:db-chest-press': 'Shoulder blades back, 3s lower, no bounce',
  'push:seated-db-overhead-press': 'Ribs down, press straight up, no arch',
  'push:db-lateral-raise': 'Lead with elbows, stop at shoulder height',
  'push:overhead-db-triceps': 'Elbows in, full stretch, no flare',
  'push:split-squat': 'Front knee over toes, torso tall, slow down',
  'push:weighted-cossack-squat': 'Heel down, chest up, go only as deep as clean',
  'push:single-leg-hip-thrust': 'Ribs down, drive through heel, pause at top',
  'push:calf-raise': 'Full stretch at bottom, 2s hold at top',
  'warmup:face-pulls': 'Pull to forehead, thumbs back, squeeze',
  'warmup:90-90-hip-rotations': 'Tall spine, rotate from the hips',
  'warmup:banded-foot-eversion': 'Slow, controlled, ankle only',
  'warmup:atg-split-squat': 'Knee past toes, back leg long, ease in',
  'warmup:side-lying-hip-abduction': 'Toes forward, lead with heel',
  'warmup:leg-swings': 'Relaxed, grow the range each swing',
  'warmup:frog-rock': 'Rock back slowly, breathe into the hips',
  'warmup:bar-hang': 'Relax the shoulders, breathe',
  'warmup:dislocators': 'Wide grip, straight arms, no forcing',
};

export function exerciseSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface ParsedStep {
  routine: 'pull' | 'push' | 'mobility' | 'flexibility';
  name: string;
  weight?: string;
}

/** `pull workout: Band pull 17x2` -> { routine: pull, name: Band pull, weight: 17kg x2 }. */
export function parseRoutineStep(text: string): ParsedStep | null {
  const m = ROUTINE_RE.exec(text);
  if (!m) return null;
  const routine = m[1]!.toLowerCase().split(' ')[0] as ParsedStep['routine'];
  let name = m[2]!.trim();
  let weight: string | undefined;
  const w = WEIGHT_RE.exec(` ${name}`);
  if (w) {
    weight = `${w[1]}kg${w[3] ? ' x2' : ''}`;
    name = ` ${name}`.replace(w[0], ' ').replace(/\s+/g, ' ').trim();
  }
  return { routine, name, weight };
}

/** Warm-up, the day's lift, then cooldown, read from every quest's routine steps. */
export function routineFor(section: WorkoutSection, day: WorkoutDay): RoutineId {
  return section === 'main' ? day : section;
}

/** Routines from quest steps (the Todoist import), used until edited in CS. */
export function routinesFromQuests(quests: readonly Quest[]): WorkoutRoutines {
  const out: WorkoutRoutines = { warmup: [], pull: [], push: [], cooldown: [] };
  const seen = new Set<string>();
  for (const q of quests) {
    for (const step of q.steps ?? []) {
      const p = parseRoutineStep(step.text);
      if (!p) continue;
      const id: RoutineId = p.routine === 'mobility' ? 'warmup' : p.routine === 'flexibility' ? 'cooldown' : p.routine;
      const key = `${id}:${exerciseSlug(p.name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out[id].push({ key, name: p.name, ...(p.weight ? { weight: p.weight } : {}) });
    }
  }
  return out;
}

/** The routines in force: user-edited ones, else the quest steps. */
export function currentRoutines(quests: readonly Quest[], plan: WorkoutPlan | undefined): WorkoutRoutines {
  return plan?.routines ?? routinesFromQuests(quests);
}

/** A key for a new exercise that does not clash with any in the routine. */
export function newExerciseKey(routines: WorkoutRoutines, id: RoutineId, name: string): string {
  const base = `${id}:${exerciseSlug(name) || 'exercise'}`;
  const taken = new Set(ROUTINE_IDS.flatMap((r) => routines[r].map((e) => e.key)));
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

/** Warm-up, the day's lift, then cooldown. */
export function buildWorkoutPlan(
  quests: readonly Quest[],
  day: WorkoutDay,
  plan: WorkoutPlan | undefined,
): PlanExercise[] {
  const r = currentRoutines(quests, plan);
  const rows: [WorkoutSection, RoutineExercise[]][] = [
    ['warmup', r.warmup],
    ['main', r[day]],
    ['cooldown', r.cooldown],
  ];
  return rows.flatMap(([section, list]) =>
    list.map((ex) => ({
      key: ex.key,
      name: ex.name,
      section,
      stepWeight: ex.weight,
      nextWeight: ex.nextWeight,
      cue: ex.cue ?? plan?.cues?.[ex.key] ?? DEFAULT_CUES[ex.key],
      target: plan?.targets?.[ex.key],
    })),
  );
}

/** Brings an open session in line with the plan: new exercises added, logged removals retained, names refreshed. */
export function syncSessionToPlan(
  session: WorkoutSession,
  quests: readonly Quest[],
  plan: WorkoutPlan | undefined,
  log: readonly WorkoutSession[] | undefined,
): WorkoutSession {
  const have = new Map(session.entries.map((e) => [e.key, e]));
  const entries = buildWorkoutPlan(quests, session.day, plan).map((ex): WorkoutEntry => {
    const cur = have.get(ex.key);
    if (cur) return { ...cur, name: ex.name, section: ex.section };
    const last = lastLogged(log, ex.key, session.id);
    return { key: ex.key, name: ex.name, section: ex.section, done: false, weight: ex.nextWeight ?? last?.weight ?? ex.stepWeight };
  });
  const active = new Set(entries.map((e) => e.key));
  for (const e of session.entries) {
    if (!active.has(e.key) && (e.done || e.weightEdited || e.reps || e.note)) entries.push(e);
  }
  return { ...session, entries };
}

/** True when the entry holds something the user recorded: a tick, reps, a note or an explicit weight edit. */
export function isRecordedEntry(e: WorkoutEntry): boolean {
  return Boolean(e.done || e.weightEdited || e.reps?.trim() || e.note?.trim());
}

/**
 * CS-270: the most recent recorded result for an exercise in another session, finished or not.
 * A weight that was only prefilled as a suggestion does not count, so a later untouched session
 * cannot hide earlier reps and notes. When nothing was recorded, the latest weight-only entry
 * (ambiguous legacy data) is still offered. Next targets live in the plan and never feed this.
 */
export function lastLogged(
  log: readonly WorkoutSession[] | undefined,
  key: string,
  excludeSessionId?: string,
): { weight?: string; reps?: string; note?: string; date: string } | null {
  const sessions = [...(log ?? [])]
    .filter((s) => s.id !== excludeSessionId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  let fallback: { weight?: string; reps?: string; note?: string; date: string } | null = null;
  for (const s of sessions) {
    const e = s.entries.find((x) => x.key === key);
    if (!e) continue;
    if (isRecordedEntry(e)) return { weight: e.weight, reps: e.reps, note: e.note, date: s.date };
    if (!fallback && e.weight) fallback = { weight: e.weight, date: s.date };
  }
  return fallback;
}

/** Alternate push and pull; first ever session is pull. */
export function nextWorkoutDay(log: readonly WorkoutSession[] | undefined): WorkoutDay {
  const last = [...(log ?? [])]
    .filter((s) => s.finishedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (!last) return 'pull';
  return last.day === 'pull' ? 'push' : 'pull';
}

/** Today's session that has not been finished, if any. */
export function openSession(log: readonly WorkoutSession[] | undefined, todayIso: string): WorkoutSession | null {
  return [...(log ?? [])].reverse().find((s) => s.date === todayIso && !s.finishedAt && s.entries.length > 0) ?? null;
}

export function startSession(
  quests: readonly Quest[],
  plan: WorkoutPlan | undefined,
  log: readonly WorkoutSession[] | undefined,
  day: WorkoutDay,
  todayIso: string,
  now: Date,
  id: string,
): WorkoutSession {
  const entries: WorkoutEntry[] = buildWorkoutPlan(quests, day, plan).map((ex) => {
    const last = lastLogged(log, ex.key);
    return {
      key: ex.key,
      name: ex.name,
      section: ex.section,
      done: false,
      weight: ex.nextWeight ?? last?.weight ?? ex.stepWeight,
    };
  });
  return { id, day, date: todayIso, startedAt: now.toISOString(), entries };
}

export function upsertSession(log: readonly WorkoutSession[] | undefined, session: WorkoutSession): WorkoutSession[] {
  const list = [...(log ?? [])];
  const idx = list.findIndex((s) => s.id === session.id);
  if (idx >= 0) list[idx] = session;
  else list.push(session);
  return list.slice(-500);
}

// ---- Training nudge ------------------------------------------------------------------

export const DEFAULT_LIFTS_PER_WEEK = 2;
export const DEFAULT_SPORT_PER_WEEK = 3;

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Monday of the ISO week containing `todayIso`. */
export function weekStartIso(todayIso: string): string {
  const d = parseIso(todayIso);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return toIso(d);
}

function doneDates(q: Quest | undefined): string[] {
  if (!q) return [];
  const fromStatus = Object.entries(q.completionStatus ?? {})
    .filter(([, o]) => o === 'on_time' || o === 'late')
    .map(([d]) => d);
  return [...new Set([...q.completedDates, ...fromStatus])];
}

export const isSport = (title: string) => /\bsport\b/i.test(title) || extraSport.test(title);
export const STRENGTH_RE = /\b(strength|push|pull|lift)/i;

export interface TrainingNudge {
  liftsDone: number;
  liftsTarget: number;
  sportDone: number;
  sportTarget: number;
  liftedToday: boolean;
  sportToday: boolean;
  /** One line telling the user what to do today. */
  message: string;
  /** True when lifting today is the right call. */
  liftToday: boolean;
  nextDay: WorkoutDay;
}

/**
 * Deterministic weekly nudge. Lifts go on days without scheduled sport;
 * when the week is running out, it says lift today regardless.
 */
export function trainingNudge(
  quests: readonly Quest[],
  log: readonly WorkoutSession[] | undefined,
  plan: WorkoutPlan | undefined,
  todayIso: string,
): TrainingNudge {
  const start = weekStartIso(todayIso);
  const inWeek = (d: string) => d >= start && d <= todayIso;
  const liftsTarget = plan?.liftsPerWeek ?? DEFAULT_LIFTS_PER_WEEK;
  const savedTarget = plan && Reflect.get(plan, targetKey);
  const sportTarget = plan?.sportPerWeek ?? (typeof savedTarget === 'number' ? savedTarget : DEFAULT_SPORT_PER_WEEK);

  const strengthQuest = quests.find((q) => !isSport(q.title) && STRENGTH_RE.test(q.title) && q.kind === 'regular');
  const sportQuest = quests.find((q) => isSport(q.title) && q.kind === 'regular');

  const liftDates = new Set<string>([
    ...(log ?? []).filter((s) => s.finishedAt).map((s) => s.date),
    ...doneDates(strengthQuest),
  ]);
  const liftsDone = [...liftDates].filter(inWeek).length;
  const sportDates = doneDates(sportQuest);
  const sportDone = sportDates.filter(inWeek).length;
  const liftedToday = liftDates.has(todayIso);

  const todayDow = parseIso(todayIso).getDay();
  const sportDays = sportQuest?.recurrence?.weekdays ?? sportQuest?.daysOfWeek ?? [];
  const sportToday = sportDays.includes(todayDow);
  const sportDoneToday = sportDates.includes(todayIso);

  // Days left in the week (today included) that have no sport.
  const daysLeft = 7 - ((todayDow + 6) % 7);
  let freeDaysLeft = 0;
  for (let i = 0; i < daysLeft; i += 1) {
    if (!sportDays.includes((todayDow + i) % 7)) freeDaysLeft += 1;
  }
  const liftsLeft = Math.max(0, liftsTarget - liftsDone);
  const nextDay = nextWorkoutDay(log);
  const dayLabel = workoutDayName(plan, nextDay);

  let liftToday = false;
  let message: string;
  if (liftedToday) {
    message = liftsLeft > 0 ? `Lifted today. ${liftsLeft} more this week.` : 'Lifting done for the week.';
  } else if (liftsLeft === 0) {
    message = sportToday && !sportDoneToday ? `${sportName} today. Lifting is done for the week.` : 'Lifting done for the week. Recover well.';
  } else if (!sportToday || liftsLeft >= daysLeft) {
    liftToday = true;
    message = `${dayLabel} day today.`;
  } else if (freeDaysLeft >= liftsLeft) {
    message = `${sportName} today. ${dayLabel} on your next free day.`;
  } else {
    liftToday = true;
    message = `${dayLabel} today, keep it light before ${sportName}.`;
  }

  return { liftsDone, liftsTarget, sportDone, sportTarget: sportQuest ? sportTarget : 0, liftedToday, sportToday, message, liftToday, nextDay };
}

/** Event any surface fires to open the workout view: `window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))`. */
export const OPEN_WORKOUT_EVENT = 'cs:open-workout';

export function isStrengthQuest(q: Quest): boolean {
  return q.kind === 'regular' && !isSport(q.title) && STRENGTH_RE.test(q.title);
}

/** Quests that open the workout view (the lift and the mobility routine). */
export function isWorkoutQuest(q: Quest): boolean {
  return isStrengthQuest(q) || (q.kind === 'regular' && /mobility/i.test(q.title));
}

/** How the strength quest reads on the board: the day's lift and the weekly tally. */
export function workoutQuestDisplay(
  quests: readonly Quest[],
  log: readonly WorkoutSession[] | undefined,
  plan: WorkoutPlan | undefined,
  todayIso: string,
): { title: string; nextTitle: string; why: string } {
  const n = trainingNudge(quests, log, plan, todayIso);
  const open = openSession(log, todayIso);
  const doneToday = [...(log ?? [])].reverse().find((s) => s.date === todayIso && s.finishedAt);
  const day = open?.day ?? doneToday?.day ?? n.nextDay;
  return {
    title: `Do the ${day} workout`,
    nextTitle: `Do the ${open?.day ?? n.nextDay} workout`,
    why: `${open ? 'In progress. ' : ''}${n.message} Lifts ${n.liftsDone}/${n.liftsTarget}${n.sportTarget ? ` · ${sportName} ${n.sportDone}/${n.sportTarget}` : ''}`,
  };
}
