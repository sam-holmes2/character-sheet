import { extraSport, sportName, targetKey } from './sportSettings.ts';
/**
 * CS-51 Workout mode. The exercise list lives in quest steps (imported from Todoist as
 * `pull workout: Cable row`, `mobility routine: Ankle circles`...), so the user edits it in the quest
 * pop-out and nothing is duplicated. A session is warm-up (mobility routine), the day's
 * lift (push or pull), then cooldown (flexibility routine). Each logged session keeps per
 * exercise: done, weight, optional reps and a free-text note ("make the reps count").
 * A PT review (the `pt-review` skill) reads the log and writes `targets` and `cues` back.
 */
import { generalList, type BodyPart, type EquipmentId } from './exerciseLibrary.ts';
import { exerciseSlug } from './exerciseSlug.ts';
import type { Quest, SheetOperation, SheetV2 } from './types';

export const WORKOUT_DAYS = ['pull', 'push'] as const;
export type WorkoutDay = (typeof WORKOUT_DAYS)[number];
export const WORKOUT_SECTIONS = ['warmup', 'main', 'finisher', 'cooldown'] as const;
export type WorkoutSection = (typeof WORKOUT_SECTIONS)[number];
/** What a log may hold. v2.0.4 stops syncing at any other word, so a finisher is stored as a marked `main`. */
export const STORED_SECTIONS = ['warmup', 'main', 'cooldown'] as const;
type StoredSection = (typeof STORED_SECTIONS)[number];
export const sectionOf = (e: Pick<WorkoutEntry, 'section' | 'finisher'>): WorkoutSection => (e.finisher ? 'finisher' : e.section);
const stored = (section: WorkoutSection): Pick<WorkoutEntry, 'section' | 'finisher'> => (section === 'finisher' ? { section: 'main', finisher: true } : { section });

export const SECTION_META: Record<WorkoutSection, { label: string; hint: string }> = {
  warmup: { label: 'Warm-up', hint: 'Mobility' },
  main: { label: 'Workout', hint: 'Strict form, make the reps count' },
  finisher: { label: 'Finisher', hint: 'If you fancy it' },
  cooldown: { label: 'Cooldown', hint: 'Flexibility' },
};

export interface WorkoutEntry {
  key: string;
  name: string;
  section: StoredSection;
  /** Read it with `sectionOf`. */
  finisher?: boolean;
  done: boolean;
  weightEdited?: boolean;
  /** Free text such as `24kg` or `17kg x2`. */
  weight?: string;
  reps?: string;
  note?: string;
}

export interface WorkoutSession {
  id: string;
  /** A saved workout's session also holds a day, because older versions of the app need one. It means nothing there. */
  day: WorkoutDay;
  /** The saved workout this session followed. Absent for a pull or push day. */
  workoutId?: string;
  /** Its name when the session started, so the log still reads right after a rename or removal. */
  workoutName?: string;
  /** Local `YYYY-MM-DD`. */
  date: string;
  startedAt: string;
  finishedAt?: string;
  entries: WorkoutEntry[];
  note?: string;
  /** The logs this one was joined from, just as they were. */
  parts?: WorkoutPart[];
  /** Someone said this is a workout of its own, so joining it to the one before is not offered. */
  keptApart?: boolean;
}

/** A log inside a joined one. It never holds pieces of its own. */
export type WorkoutPart = Omit<WorkoutSession, 'parts'>;

/** One exercise in an editable routine. `key` stays fixed on rename so history carries over. */
export interface RoutineExercise {
  key: string;
  name: string;
  /** Default weight shown until a session logs one, e.g. `24kg`. */
  weight?: string;
  cue?: string;
  /** How much to do, such as `2 to 3 sets of 8 to 12`. */
  dose?: string;
  nextWeight?: string;
  nextReps?: string;
  nextNote?: string;
}

/** A workout someone built from their equipment or wrote themselves. */
export interface SavedWorkout {
  id: string;
  name: string;
  warmup: RoutineExercise[];
  main: RoutineExercise[];
  cooldown: RoutineExercise[];
  /** What it was built for, so a swap offers only what they have. */
  equipment?: EquipmentId[];
  /** ISO time. When two devices both changed it, the newer one stays. */
  updatedAt: string;
  /** Removed workouts stay in the data, so a device that was offline cannot bring one back by accident. */
  removedAt?: string;
}

export const ROUTINE_IDS = ['warmup', 'pull', 'push', 'cooldown'] as const;
export type RoutineId = (typeof ROUTINE_IDS)[number];
export type WorkoutRoutines = Record<RoutineId, RoutineExercise[]>;
/** The lists behind one session: its routines, and the finishers every workout shares. */
export type SessionRoutines = WorkoutRoutines & { finisher: RoutineExercise[] };
export type SessionListId = keyof SessionRoutines;

export interface WorkoutPlan {
  /** Editable routines; once set they replace the quest-step routines. */
  routines?: WorkoutRoutines;
  /** Short form cue per exercise key. The shared app has none of its own. */
  cues?: Record<string, string>;
  /** What to aim for next time per exercise key, written by the PT review. */
  targets?: Record<string, string>;
  /** One-paragraph summary from the last PT review, shown at the top of the session. */
  reviewNote?: string;
  reviewedAt?: string;
  /** Weekly targets the nudge works to (2 lifts, optional sport). */
  liftsPerWeek?: number;
  sportPerWeek?: number;
  /** The names given to the two original days. An unnamed one goes by its stored id. */
  dayNames?: Partial<Record<WorkoutDay, string>>;
  /** Original days taken out of the plan. Their exercises and sessions stay in the data. */
  removedDays?: WorkoutDay[];
  /** Plan order: day ids and saved workout ids. Any not listed come after, original days first. */
  order?: string[];
  /** Workouts someone made. Read them with `savedWorkouts`, change them with `withWorkout`. */
  workouts?: SavedWorkout[];
  /** One menu of optional finishers, the same in every workout. */
  finishers?: RoutineExercise[];
  /** Equipment ticked last time in the builder. */
  equipment?: EquipmentId[];
}

/** The saved workouts to show, removed ones left out. */
export function savedWorkouts(plan: WorkoutPlan | undefined): SavedWorkout[] {
  return (plan?.workouts ?? []).filter((w) => !w.removedAt);
}

/** The whole list with one workout added or replaced. Always the whole list: older versions of the app overwrite it. */
export function withWorkout(plan: WorkoutPlan | undefined, workout: SavedWorkout): SavedWorkout[] {
  const list = plan?.workouts ?? [];
  // Saved by a device whose clock runs fast: this change still comes after it.
  const last = list.find((w) => w.id === workout.id)?.updatedAt;
  if (last && last >= workout.updatedAt) workout = { ...workout, updatedAt: new Date(Date.parse(last) + 1).toISOString() };
  return list.some((w) => w.id === workout.id) ? list.map((w) => (w.id === workout.id ? workout : w)) : [...list, workout];
}

/** Applies a plan change. Saved workouts merge one by one, so a list from another device never drops one made here. */
export function patchWorkoutPlan(plan: WorkoutPlan | undefined, patch: Partial<WorkoutPlan>): WorkoutPlan {
  const next = { ...plan, ...patch };
  // A review usually sends a few cues: keep the rest.
  if (patch.cues) next.cues = { ...plan?.cues, ...patch.cues };
  if (patch.dayNames) next.dayNames = { ...plan?.dayNames, ...patch.dayNames };
  if (!patch.workouts || !plan?.workouts) return next;
  const mine = new Map(plan.workouts.map((w) => [w.id, w]));
  const merged = patch.workouts.map((w) => {
    const cur = mine.get(w.id);
    mine.delete(w.id);
    return cur && cur.updatedAt > w.updatedAt ? cur : w;
  });
  return { ...next, workouts: [...merged, ...mine.values()] };
}

/** Moving that is not a workout in the plan. The ids are reserved, and an older version reads them as a saved workout's. */
export const STANDALONE = { mobility: 'saved-mobility', flexibility: 'saved-flexibility', misc: 'saved-misc' } as const;
export const isStandalone = (workoutId: string | undefined) => Object.values<string | undefined>(STANDALONE).includes(workoutId);
const STANDALONE_NAMES: Record<string, string> = { [STANDALONE.mobility]: 'Mobility', [STANDALONE.flexibility]: 'Flexibility', [STANDALONE.misc]: 'Misc' };

/** What a session is called: the saved workout's name, or the day's. */
export function sessionName(plan: WorkoutPlan | undefined, session: Pick<WorkoutSession, 'day' | 'workoutId' | 'workoutName'>): string {
  if (!session.workoutId) return workoutDayName(plan, session.day);
  if (isStandalone(session.workoutId)) return STANDALONE_NAMES[session.workoutId]!;
  return session.workoutName ?? plan?.workouts?.find((w) => w.id === session.workoutId)?.name ?? 'Workout';
}

/** A training day's name on this sheet. */
export function workoutDayName(plan: WorkoutPlan | undefined, day: WorkoutDay): string {
  return plan?.dayNames?.[day] ?? `${day.charAt(0).toUpperCase()}${day.slice(1)}`;
}

/** One workout in someone's plan: an original day they use, or one they made. */
export interface PlannedWorkout {
  /** The day's id, or the saved workout's. */
  id: string;
  name: string;
  /** The day its sessions carry. It means nothing for a saved workout. */
  day: WorkoutDay;
  workoutId?: string;
  exercises: number;
}

const itemId = (s: Pick<WorkoutSession, 'day' | 'workoutId'>) => s.workoutId ?? s.day;

/** Everything in the plan, in order. An original day shows only if it has exercises or something recorded in it. */
export function plannedWorkouts(quests: readonly Quest[], plan: WorkoutPlan | undefined, log: readonly WorkoutSession[] | undefined): PlannedWorkout[] {
  const r = currentRoutines(quests, plan);
  const used = (day: WorkoutDay) => r[day].length > 0 || (log ?? []).some((s) => !s.workoutId && s.day === day && s.entries.some(isRecordedEntry));
  const items: PlannedWorkout[] = [
    ...WORKOUT_DAYS.filter((day) => !plan?.removedDays?.includes(day) && used(day)).map((day) => ({
      id: day, day, name: workoutDayName(plan, day), exercises: r.warmup.length + r[day].length + r.cooldown.length,
    })),
    ...savedWorkouts(plan).map((w) => ({
      id: w.id, day: 'pull' as const, workoutId: w.id, name: w.name, exercises: w.warmup.length + w.main.length + w.cooldown.length,
    })),
  ];
  const at = (id: string) => {
    const i = plan?.order?.indexOf(id) ?? -1;
    return i < 0 ? Infinity : i;
  };
  return items.sort((a, b) => (at(a.id) === at(b.id) ? 0 : at(a.id) - at(b.id)));
}

/**
 * True for a finished session with work logged from the workout itself. A note alone, or only the warm-up,
 * finisher or cooldown, is kept but is not a workout done, and nor is Mobility, Flexibility or Misc. A workout someone made with no main part counts on what it has.
 */
export function isWorkoutDone(s: WorkoutSession): boolean {
  if (!s.finishedAt || isStandalone(s.workoutId)) return false;
  const main = s.entries.filter((e) => sectionOf(e) === 'main');
  return (main.length || !s.workoutId ? main : s.entries).some(isRecordedEntry);
}

/** The workout after the one last finished, going round in plan order. The first one to begin with. */
export function nextWorkout(quests: readonly Quest[], plan: WorkoutPlan | undefined, log: readonly WorkoutSession[] | undefined): PlannedWorkout | null {
  const items = plannedWorkouts(quests, plan, log);
  const last = [...(log ?? [])]
    .filter((s) => isWorkoutDone(s) && items.some((i) => i.id === itemId(s)))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return items[last ? (items.findIndex((i) => i.id === itemId(last)) + 1) % items.length : 0] ?? null;
}

/** An original day in the shape the workout editor uses. Its warm-up and cooldown are shared with the other day. */
export function dayAsWorkout(quests: readonly Quest[], plan: WorkoutPlan | undefined, day: WorkoutDay): SavedWorkout {
  const r = currentRoutines(quests, plan);
  return { id: day, name: workoutDayName(plan, day), warmup: r.warmup, main: r[day], cooldown: r.cooldown, updatedAt: '' };
}

/** Puts an edited day back, leaving the other day's exercises and every key as they were. */
export function dayPatch(quests: readonly Quest[], plan: WorkoutPlan | undefined, day: WorkoutDay, w: SavedWorkout): Partial<WorkoutPlan> {
  return { routines: { ...currentRoutines(quests, plan), warmup: w.warmup, [day]: w.main, cooldown: w.cooldown }, dayNames: { [day]: w.name } };
}

export const isWorkoutDay = (id: string): id is WorkoutDay => (WORKOUT_DAYS as readonly string[]).includes(id);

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

export { exerciseSlug };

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
export function routineFor(section: WorkoutSection, day: WorkoutDay): SessionListId {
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

/** The lists a session follows. A saved workout's main list sits under `pull`, the day its sessions carry. */
export function routinesForSession(quests: readonly Quest[], plan: WorkoutPlan | undefined, workoutId?: string): SessionRoutines {
  const finisher = plan?.finishers ?? [];
  if (!workoutId) return { ...currentRoutines(quests, plan), finisher };
  if (isStandalone(workoutId)) {
    const none = { warmup: [], pull: [], push: [], finisher: [], cooldown: [] };
    if (workoutId === STANDALONE.mobility) return { ...none, warmup: everyList(quests, plan, 'warmup') };
    return workoutId === STANDALONE.flexibility ? { ...none, cooldown: everyList(quests, plan, 'cooldown') } : none;
  }
  const w = plan?.workouts?.find((x) => x.id === workoutId);
  return { warmup: w?.warmup ?? [], pull: w?.main ?? [], push: [], finisher, cooldown: w?.cooldown ?? [] };
}

/** Every warm-up or cooldown exercise in someone's workouts, once each. A few general ones until they have any. */
function everyList(quests: readonly Quest[], plan: WorkoutPlan | undefined, id: 'warmup' | 'cooldown'): RoutineExercise[] {
  const all = [...currentRoutines(quests, plan)[id], ...savedWorkouts(plan).flatMap((w) => w[id])];
  const once = [...new Map([...all].reverse().map((e) => [e.key, e])).values()].reverse();
  return once.length ? once : generalList(id);
}

/**
 * A key for an exercise added in the editor. The same name gets the same key in every workout,
 * so its last weight and reps follow it. A key whose exercise has been renamed is left to its history.
 */
export function savedExerciseKey(plan: WorkoutPlan | undefined, name: string, taken: readonly string[]): string {
  const slug = exerciseSlug(name).slice(0, 50) || 'exercise';
  const others = [...(plan?.workouts ?? []).flatMap((w) => [...w.warmup, ...w.main, ...w.cooldown]), ...ROUTINE_IDS.flatMap((id) => plan?.routines?.[id] ?? []), ...(plan?.finishers ?? [])];
  const same = (a: string) => a.trim().toLowerCase() === name.trim().toLowerCase();
  const free = (key: string) => !taken.includes(key) && !others.some((e) => e.key === key && !same(e.name));
  let key = `move:${slug}`;
  for (let n = 2; !free(key); n += 1) key = `move:${slug}-${n}`;
  return key;
}

/** A key for a new exercise that does not clash with any in the routine. */
export function newExerciseKey(routines: SessionRoutines, id: SessionListId, name: string): string {
  const base = `${id}:${exerciseSlug(name) || 'exercise'}`;
  const taken = new Set(Object.values(routines).flatMap((list) => list.map((e) => e.key)));
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}-${n}`;
  return key;
}

/** Warm-up, the day's lift, finishers, then cooldown. */
export function buildWorkoutPlan(
  quests: readonly Quest[],
  day: WorkoutDay,
  plan: WorkoutPlan | undefined,
  workoutId?: string,
): PlanExercise[] {
  const r = routinesForSession(quests, plan, workoutId);
  const rows: [WorkoutSection, RoutineExercise[]][] = [
    ['warmup', r.warmup],
    ['main', r[day]],
    ['finisher', r.finisher],
    ['cooldown', r.cooldown],
  ];
  return rows.flatMap(([section, list]) =>
    list.map((ex) => ({
      key: ex.key,
      name: ex.name,
      section,
      stepWeight: ex.weight,
      nextWeight: ex.nextWeight,
      cue: ex.cue ?? plan?.cues?.[ex.key],
      target: plan?.targets?.[ex.key] ?? ex.dose,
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
  // Its workout has not reached this device: leave what is logged alone.
  if (session.workoutId && !plan?.workouts?.some((w) => w.id === session.workoutId)) return session;
  const have = new Map(session.entries.map((e) => [e.key, e]));
  const entries = buildWorkoutPlan(quests, session.day, plan, session.workoutId).map((ex): WorkoutEntry => {
    const cur = have.get(ex.key);
    if (cur) {
      const { finisher: _, ...rest } = cur;
      return { ...rest, name: ex.name, ...stored(ex.section) };
    }
    const last = lastLogged(log, ex.key, session.id);
    return { key: ex.key, name: ex.name, ...stored(ex.section), done: false, weight: ex.nextWeight ?? last?.weight ?? ex.stepWeight };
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

/** Past this, someone has come back to a workout rather than carried on with it. */
const STILL_GOING_MS = 6 * 3_600_000;
const stillGoing = (s: WorkoutSession, now: number) => {
  const ago = now - Date.parse(s.startedAt);
  return ago >= 0 && ago < STILL_GOING_MS;
};

/** The session still going, if any: today's, or one begun last night and carried past midnight. */
export function openSession(log: readonly WorkoutSession[] | undefined, todayIso: string, now = Date.now()): WorkoutSession | null {
  const list = [...(log ?? [])].reverse().filter((s) => !s.finishedAt && s.entries.length > 0);
  const lateNight = (s: WorkoutSession) => s.date < todayIso && stillGoing(s, now) && s.entries.some(isRecordedEntry);
  return list.find((s) => s.date === todayIso) ?? list.find(lateNight) ?? null;
}

/**
 * What opening Workout goes straight back into. Hours later it asks instead, and the list offers the unfinished one.
 * A session holding only a Brain dump counts, so the note is never orphaned (CS-273).
 */
export function sessionToResume(log: readonly WorkoutSession[] | undefined, todayIso: string, now = Date.now()): WorkoutSession | null {
  const going = (log ?? []).filter((s) => stillGoing(s, now));
  return openSession(going, todayIso, now) ?? going.reverse().find((s) => s.date === todayIso && !s.finishedAt && s.note?.trim()) ?? null;
}

export function startSession(
  quests: readonly Quest[],
  plan: WorkoutPlan | undefined,
  log: readonly WorkoutSession[] | undefined,
  day: WorkoutDay,
  todayIso: string,
  now: Date,
  id: string,
  workoutId?: string,
): WorkoutSession {
  const entries: WorkoutEntry[] = buildWorkoutPlan(quests, day, plan, workoutId).map((ex) => {
    const last = lastLogged(log, ex.key);
    return {
      key: ex.key,
      name: ex.name,
      ...stored(ex.section),
      done: false,
      weight: ex.nextWeight ?? last?.weight ?? ex.stepWeight,
    };
  });
  const workoutName = workoutId && plan?.workouts?.find((w) => w.id === workoutId)?.name;
  return { id, day, ...(workoutId ? { workoutId } : {}), ...(workoutName ? { workoutName } : {}), date: todayIso, startedAt: now.toISOString(), entries };
}

/**
 * An open session moved to the other day. Only the main lifts change: anything recorded in the warm-up, finisher
 * or cooldown stays, even if it has since left the plan, and so do the note and the time it began.
 */
export function switchedDay(session: WorkoutSession, fresh: WorkoutSession): WorkoutSession {
  const keep = new Map(session.entries.filter((e) => sectionOf(e) !== 'main').map((e) => [e.key, e]));
  const entries = fresh.entries.map((e) => keep.get(e.key) ?? e);
  const listed = new Set(entries.map((e) => e.key));
  return {
    ...fresh, startedAt: session.startedAt, note: session.note,
    entries: [...entries, ...[...keep.values()].filter((e) => !listed.has(e.key) && isRecordedEntry(e))],
  };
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
/** A title that means a workout. Push or pull alone does not: `Push the report` and `Push-ups` are not one. */
function isLiftTitle(title: string): boolean {
  if (/\b(strength|lift|lifts|lifting|weights)\b/i.test(title)) return true;
  if (/\bpush\b/i.test(title) && /\bpull\b/i.test(title)) return true;
  return /^\s*(push|pull)( day| session)?\s*$/i.test(title) || (/\bworkout\b/i.test(title) && !/mobility/i.test(title));
}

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
  /** The workout that comes next in the plan, or null when there is none. */
  next: PlannedWorkout | null;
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

  const strengthQuest = quests.find((q) => isStrengthQuest(q));
  const sportQuest = quests.find((q) => isSport(q.title) && q.kind === 'regular');

  const liftDates = new Set<string>([
    ...(log ?? []).filter(isWorkoutDone).map((s) => s.date),
    ...doneDates(strengthQuest),
  ]);
  const liftsDone = [...liftDates].filter(inWeek).length;
  const sportDates = doneDates(sportQuest);
  const sportDone = sportDates.filter(inWeek).length;
  const liftedToday = liftDates.has(todayIso);

  const todayDow = parseIso(todayIso).getDay();
  const sportDays = sportQuest?.recurrence?.weekdays ?? sportQuest?.daysOfWeek ?? [];
  const sportToday = sportDays.includes(todayDow);
  const savedTarget = plan && Reflect.get(plan, targetKey);
  // With no target set, aim for the days this player already scheduled.
  const sportTarget = plan?.sportPerWeek ?? (typeof savedTarget === 'number' ? savedTarget : Math.max(1, sportDays.length));
  const sportDoneToday = sportDates.includes(todayIso);

  // Days left in the week (today included) that have no sport.
  const daysLeft = 7 - ((todayDow + 6) % 7);
  let freeDaysLeft = 0;
  for (let i = 0; i < daysLeft; i += 1) {
    if (!sportDays.includes((todayDow + i) % 7)) freeDaysLeft += 1;
  }
  const liftsLeft = Math.max(0, liftsTarget - liftsDone);
  const next = nextWorkout(quests, plan, log);
  const unnamedDay = next && !next.workoutId && !plan?.dayNames?.[next.day];
  const label = next ? `${next.name}${unnamedDay ? ' day' : ''}` : 'Workout';

  let liftToday = false;
  let message: string;
  if (liftedToday) {
    message = liftsLeft > 0 ? `Lifted today. ${liftsLeft} more this week.` : 'Lifting done for the week.';
  } else if (liftsLeft === 0) {
    message = sportToday && !sportDoneToday ? `${sportName} today. Lifting is done for the week.` : 'Lifting done for the week. Recover well.';
  } else if (!sportToday || liftsLeft >= daysLeft) {
    liftToday = true;
    message = `${label} today.`;
  } else if (freeDaysLeft >= liftsLeft) {
    message = `${sportName} today. ${label} on your next free day.`;
  } else {
    liftToday = true;
    message = `${label} today, keep it light before ${sportName}.`;
  }

  return { liftsDone, liftsTarget, sportDone, sportTarget: sportQuest ? sportTarget : 0, liftedToday, sportToday, message, liftToday, next };
}

/** Event any surface fires to open the workout view: `window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT))`. */
export const OPEN_WORKOUT_EVENT = 'cs:open-workout';
/** What the event may carry: go straight to the builder, with this equipment ticked. */
export interface OpenWorkout { build: true; equipment?: EquipmentId[]; sore?: BodyPart[] }

export function isStrengthQuest(q: Quest): boolean {
  return q.kind === 'regular' && !isSport(q.title) && isLiftTitle(q.title);
}

/** Quests that open the workout view (the lift and the mobility routine). */
export function isWorkoutQuest(q: Quest): boolean {
  return isStrengthQuest(q) || (q.kind === 'regular' && /mobility/i.test(q.title));
}

/**
 * The Quests a finished session ticks, each worth its own XP: the strength Quest for a main exercise, the
 * mobility Quest for a warm-up, a flexibility Quest for a cooldown. Only work done counts. One already done for that day, or for a later one, is left alone,
 * and one that paid out before being cleared is ticked on the day it paid, so it never pays twice.
 */
export function finishedQuests(sheet: Pick<SheetV2, 'quests' | 'xpLog'>, session: WorkoutSession): SheetOperation[] {
  const did = (section: WorkoutSection) => session.entries.some((e) => e.done && sectionOf(e) === section);
  const named = (title: RegExp) => sheet.quests.find((q) => q.kind === 'regular' && title.test(q.title));
  const quests = new Set([
    did('main') && sheet.quests.find(isStrengthQuest),
    did('warmup') && named(/mobility/i),
    did('cooldown') && named(/flexibility|stretch/i),
  ]);
  return [...quests].flatMap((q): SheetOperation[] => {
    if (!q || q.completedDates.some((d) => d >= session.date)) return [];
    const paid = sheet.xpLog.find((x) => x.sourceType === 'quest' && x.sourceId === q.id && x.date >= session.date);
    return [{ type: 'setQuestOutcome', questId: q.id, outcome: 'on_time', dateIso: paid?.date ?? session.date }];
  });
}

/** How the strength quest reads on the board: the day's lift and the weekly tally. */
export function workoutQuestDisplay(
  quests: readonly Quest[],
  log: readonly WorkoutSession[] | undefined,
  plan: WorkoutPlan | undefined,
  todayIso: string,
): { title: string; nextTitle: string; why: string; named: boolean } {
  const n = trainingNudge(quests, log, plan, todayIso);
  const open = openSession(log, todayIso);
  const doneToday = [...(log ?? [])].reverse().find((s) => s.date === todayIso && isWorkoutDone(s));
  const titleOf = (s: WorkoutSession | null | undefined) => {
    const item = s ?? n.next;
    if (!item) return 'Do a workout';
    const name = s ? sessionName(plan, s) : n.next!.name;
    // A day nobody has named reads as it always has.
    const said = item.workoutId || plan?.dayNames?.[item.day] ? name : name.toLowerCase();
    return `Do the ${said}${/\b(workout|session|day)( \d+)?$/i.test(said) ? '' : ' workout'}`;
  };
  return {
    /** False when there is no workout to name, so the Quest keeps its own title. */
    named: !!(open ?? doneToday ?? n.next),
    title: titleOf(open ?? doneToday),
    nextTitle: titleOf(open),
    why: `${open ? 'In progress. ' : ''}${n.message} Lifts ${n.liftsDone}/${n.liftsTarget}${n.sportTarget ? ` · ${sportName} ${n.sportDone}/${n.sportTarget}` : ''}`,
  };
}
