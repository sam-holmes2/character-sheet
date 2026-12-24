/**
 * Training history for Stats and the finish screen. Reads the CS-51 workout log as is
 * (weight and reps stay free text so the `pt-review` skill keeps reading the same shape)
 * and parses numbers out of it here. Only positive signals: personal bests and sessions
 * done. No streaks, no missed-day counts (CS "Out of Scope / Never").
 */
import { isWorkoutDone, sectionOf, type WorkoutSection, type WorkoutSession } from './workout';

/** Every number in a free-text field: `8, 8, 6` -> [8, 8, 6]; `17kg x2` -> [17] (the x2 is a pair, not a load). */
export function numbersIn(text: string | undefined): number[] {
  if (!text) return [];
  const cleaned = text.replace(/x\s*2\b/gi, ' ');
  return [...cleaned.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((n) => Number.isFinite(n));
}

/** Load in kg from a weight field: the first number, or null for bodyweight or blank. */
export function loadOf(weight: string | undefined): number | null {
  const n = numbersIn(weight);
  return n.length ? n[0]! : null;
}

/** Best set and total reps from a reps field such as `8, 8, 6` or `12`. */
export function repsOf(reps: string | undefined): { best: number; total: number } | null {
  const n = numbersIn(reps).filter((x) => Number.isInteger(x) && x > 0 && x < 1000);
  if (!n.length) return null;
  return { best: Math.max(...n), total: n.reduce((a, b) => a + b, 0) };
}

export interface ExercisePoint {
  date: string;
  sessionId: string;
  load: number | null;
  bestReps: number | null;
  totalReps: number | null;
}

export interface ExerciseHistory {
  key: string;
  name: string;
  section: WorkoutSection;
  points: ExercisePoint[];
  bestLoad: { value: number; date: string } | null;
  bestReps: { value: number; date: string } | null;
  lastDate: string;
}

function sessionsOldestFirst(log: readonly WorkoutSession[] | undefined): WorkoutSession[] {
  return [...(log ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Per exercise, one point per session where it was ticked or has a number logged. */
export function exerciseHistories(log: readonly WorkoutSession[] | undefined): ExerciseHistory[] {
  const byKey = new Map<string, ExerciseHistory>();
  for (const s of sessionsOldestFirst(log)) {
    for (const e of s.entries) {
      const load = loadOf(e.weight);
      const reps = repsOf(e.reps);
      if (!e.done && !reps) continue;
      let h = byKey.get(e.key);
      if (!h) {
        h = { key: e.key, name: e.name, section: sectionOf(e), points: [], bestLoad: null, bestReps: null, lastDate: s.date };
        byKey.set(e.key, h);
      }
      h.name = e.name;
      h.lastDate = s.date;
      h.points.push({ date: s.date, sessionId: s.id, load, bestReps: reps?.best ?? null, totalReps: reps?.total ?? null });
      if (load !== null && (!h.bestLoad || load > h.bestLoad.value)) h.bestLoad = { value: load, date: s.date };
      if (reps && (!h.bestReps || reps.best > h.bestReps.value)) h.bestReps = { value: reps.best, date: s.date };
    }
  }
  return [...byKey.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.name.localeCompare(b.name));
}

export interface NewBest {
  key: string;
  name: string;
  kind: 'load' | 'reps';
  value: number;
  previous: number;
}

/**
 * Bests this session beat compared with every earlier session. A first-ever number is not a
 * "best" (nothing to beat), so a new exercise never fakes a celebration.
 */
export function newBests(session: WorkoutSession, log: readonly WorkoutSession[] | undefined): NewBest[] {
  const earlier = (log ?? []).filter((s) => s.id !== session.id && s.startedAt < session.startedAt);
  const prior = new Map(exerciseHistories(earlier).map((h) => [h.key, h]));
  const out: NewBest[] = [];
  for (const e of session.entries) {
    const h = prior.get(e.key);
    if (!h) continue;
    const load = loadOf(e.weight);
    const reps = repsOf(e.reps);
    if (e.done && load !== null && h.bestLoad && load > h.bestLoad.value) {
      out.push({ key: e.key, name: e.name, kind: 'load', value: load, previous: h.bestLoad.value });
    }
    if (reps && h.bestReps && reps.best > h.bestReps.value) {
      out.push({ key: e.key, name: e.name, kind: 'reps', value: reps.best, previous: h.bestReps.value });
    }
  }
  return out;
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function mondayOf(iso: string): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toIso(d);
}

export interface WeekCount {
  weekStart: string;
  pull: number;
  push: number;
  /** Saved workouts, which are neither a pull nor a push day. */
  other: number;
}

/** Finished sessions per ISO week, oldest first, for the last `weeks` weeks including this one. */
export function sessionsPerWeek(log: readonly WorkoutSession[] | undefined, todayIso: string, weeks: number): WeekCount[] {
  const thisMonday = parseIso(mondayOf(todayIso));
  const out: WeekCount[] = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const d = new Date(thisMonday);
    d.setDate(d.getDate() - i * 7);
    out.push({ weekStart: toIso(d), pull: 0, push: 0, other: 0 });
  }
  const idx = new Map(out.map((w, i) => [w.weekStart, i]));
  for (const s of log ?? []) {
    if (!isWorkoutDone(s)) continue;
    const i = idx.get(mondayOf(s.date));
    if (i === undefined) continue;
    out[i]![s.workoutId ? 'other' : s.day] += 1;
  }
  return out;
}

export interface TrainingTotals {
  sessions: number;
  thisMonth: number;
  lastMonth: number;
  personalBests: number;
}

export function trainingTotals(log: readonly WorkoutSession[] | undefined, todayIso: string): TrainingTotals {
  const finished = (log ?? []).filter(isWorkoutDone);
  const month = todayIso.slice(0, 7);
  const t = parseIso(todayIso);
  const prev = toIso(new Date(t.getFullYear(), t.getMonth() - 1, 1)).slice(0, 7);
  let personalBests = 0;
  const ordered = sessionsOldestFirst(finished);
  for (const s of ordered) personalBests += newBests(s, ordered).length;
  return {
    sessions: finished.length,
    thisMonth: finished.filter((s) => s.date.startsWith(month)).length,
    lastMonth: finished.filter((s) => s.date.startsWith(prev)).length,
    personalBests,
  };
}

export interface LiftTrend {
  key: string;
  name: string;
  metric: 'load' | 'reps';
  last: number;
  /** Gain over the window's first logged value; only ever positive or null (no "down" signal). */
  gain: number | null;
  lastDate: string;
}

export interface MovementSnippet {
  /** This week's finished sessions. */
  thisWeek: WeekCount;
  /** Last `weeks` weeks, oldest first, for the mini bars. */
  weeks: WeekCount[];
  lifts: LiftTrend[];
}

/**
 * CS-90: the small progress card shown where a workout starts. Main lifts logged in the last
 * `windowDays`, newest first, each with its latest number and any gain across that window.
 * Positive signals only, as Stats > Training.
 */
export function movementSnippet(
  log: readonly WorkoutSession[] | undefined,
  todayIso: string,
  opts: { weeks?: number; windowDays?: number; maxLifts?: number } = {},
): MovementSnippet {
  const weeks = sessionsPerWeek(log, todayIso, opts.weeks ?? 4);
  const from = parseIso(todayIso);
  from.setDate(from.getDate() - (opts.windowDays ?? 28));
  const fromIso = toIso(from);
  const lifts: LiftTrend[] = [];
  for (const h of exerciseHistories(log)) {
    if (h.section !== 'main' || h.lastDate < fromIso) continue;
    const recent = h.points.filter((p) => p.date >= fromIso);
    const loads = recent.map((p) => p.load).filter((v): v is number => v !== null);
    const reps = recent.map((p) => p.bestReps).filter((v): v is number => v !== null);
    const metric = loads.length ? 'load' : reps.length ? 'reps' : null;
    if (!metric) continue;
    const vals = metric === 'load' ? loads : reps;
    const last = vals[vals.length - 1]!;
    const diff = last - vals[0]!;
    lifts.push({ key: h.key, name: h.name, metric, last, gain: vals.length > 1 && diff > 0 ? diff : null, lastDate: h.lastDate });
  }
  return { thisWeek: weeks[weeks.length - 1]!, weeks, lifts: lifts.slice(0, opts.maxLifts ?? 4) };
}
