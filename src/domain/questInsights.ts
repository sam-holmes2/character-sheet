/**
 * CS-76: Pure domain helper for inline regular-quest stats in the quest pop-out.
 *
 * Reuses the normalised `0..100` intensity model from `habitHeatmap.ts` for the
 * compact history strip and computes honest summary stats + check-in measure
 * correlations guarded against small-N noise.
 */
import { habitCellAt, habitStreak, type HabitCell } from './habitHeatmap';
import { addDays } from './recurrence';
import { MEASURE_META, type CheckInReading, type ElementId, type MeasureId, type Quest } from './types';

export const DEFAULT_STRIP_DAYS = 60;
export const CORRELATION_MIN_TOTAL = 5;
export const CORRELATION_MIN_GROUP = 2;
export const CORRELATION_MIN_ABS_R = 0.15;
export const CORRELATION_MIN_ABS_DELTA = 2;

export interface QuestMeasureCorrelation {
  measureId: MeasureId;
  label: string;
  element: ElementId;
  /** Mean measure score (0..100) on check-in days when the quest was completed. */
  meanWhenDone: number;
  /** Mean measure score (0..100) on check-in days when the quest was not completed. */
  meanWhenNotDone: number;
  /** `meanWhenDone - meanWhenNotDone`, rounded to 1 decimal. */
  delta: number;
  /** Point-biserial Pearson r between completion (0/1) and measure score. */
  r: number;
  doneDays: number;
  notDoneDays: number;
  totalDays: number;
}

export interface QuestInsights {
  /** Compact daily strip (oldest -> newest, ending on `todayIso`). */
  cells: HabitCell[];
  /** Total unique completed days (all-time). */
  totalCompletions: number;
  /** Completions in the last 30 days (`done` + `late`). */
  done30d: number;
  /** Scheduled & decided days in the last 30 days (excludes today when still pending). */
  scheduled30d: number;
  /** Explicitly missed days in the last 30 days. */
  missed30d: number;
  /** 30d completion percentage against scheduled days, or `null` when unscheduled. */
  rate30d: number | null;
  /** Completions per week over the last 30 days, rounded to 1 decimal. */
  cadence30dPerWeek: number;
  /** All-time completions per week since first recorded/anchored date (`null` if < 7 days of span). */
  cadenceAllPerWeek: number | null;
  /** Current consecutive streak. */
  streak: number;
  /** Most recent completion date (`YYYY-MM-DD`), or `null`. */
  lastDoneIso: string | null;
  /** Top check-in measure correlations passing sample and signal guards (up to `maxCorrelations`). */
  topCorrelations: QuestMeasureCorrelation[];
  /** Total check-in days in the correlation window. */
  correlationWindowDays: number;
  /** Check-in days in the window where the quest was done. */
  correlationDoneDays: number;
  /** Check-in days in the window where the quest was not done. */
  correlationNotDoneDays: number;
}

export interface QuestInsightsOptions {
  stripDays?: number;
  maxCorrelations?: number;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T12:00:00Z`);
  const b = Date.parse(`${toIso}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function pearsonBinary(pairs: readonly { done: 0 | 1; y: number }[]): number | null {
  const n = pairs.length;
  if (n < CORRELATION_MIN_TOTAL) return null;
  let sumX = 0;
  let sumY = 0;
  for (const p of pairs) {
    sumX += p.done;
    sumY += p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const p of pairs) {
    const dx = p.done - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom < 1e-9) return null;
  return Math.max(-1, Math.min(1, num / denom));
}

function buildDoneSet(quest: Quest): Set<string> {
  const done = new Set<string>(quest.completedDates);
  if (quest.completionStatus) {
    for (const [dateIso, outcome] of Object.entries(quest.completionStatus)) {
      if (outcome === 'on_time' || outcome === 'late') {
        done.add(dateIso);
      }
    }
  }
  return done;
}

function earliestQuestDate(quest: Quest, doneSet: ReadonlySet<string>, todayIso: string): string {
  let earliest = todayIso;
  for (const d of doneSet) {
    if (d < earliest) earliest = d;
  }
  if (quest.completionStatus) {
    for (const d of Object.keys(quest.completionStatus)) {
      if (d < earliest) earliest = d;
    }
  }
  if (quest.recurrence?.anchor && quest.recurrence.anchor < earliest) {
    earliest = quest.recurrence.anchor;
  }
  return earliest;
}

/**
 * Compute compact history strip, cadence/streak summary, and top check-in measure
 * correlations for a single quest.
 */
export function buildQuestInsights(
  quest: Quest,
  checkInHistory: readonly CheckInReading[],
  todayIso: string,
  options: QuestInsightsOptions = {},
): QuestInsights {
  const stripDays = Math.max(7, Math.min(180, options.stripDays ?? DEFAULT_STRIP_DAYS));
  const maxCorrelations = Math.max(0, options.maxCorrelations ?? 3);

  const doneSet = buildDoneSet(quest);
  const startIso = addDays(todayIso, -(stripDays - 1));
  const cells: HabitCell[] = [];
  for (let i = 0; i < stripDays; i += 1) {
    const dateIso = addDays(startIso, i);
    cells.push(habitCellAt(quest, dateIso, todayIso, doneSet));
  }

  // Last 30 days summary (reusing the tail of `cells` when stripDays >= 30).
  const start30Iso = addDays(todayIso, -29);
  const cells30 =
    stripDays >= 30
      ? cells.slice(-30)
      : Array.from({ length: 30 }, (_, idx) => habitCellAt(quest, addDays(start30Iso, idx), todayIso, doneSet));

  let done30d = 0;
  let scheduled30d = 0;
  let missed30d = 0;
  for (const c of cells30) {
    const isDone = c.status === 'done' || c.status === 'late';
    if (isDone) done30d += 1;
    if (c.status === 'missed') missed30d += 1;
    // Exclude today if still pending so a habit due later today doesn't look missed.
    if (c.scheduled && c.status !== 'pending') {
      scheduled30d += 1;
    }
  }

  const totalCompletions = doneSet.size;
  const lastDoneIso = totalCompletions > 0 ? [...doneSet].sort().at(-1) ?? null : null;
  const earliest = earliestQuestDate(quest, doneSet, todayIso);
  const spanDays = Math.max(1, diffDaysIso(earliest, todayIso) + 1);

  const rate30d = scheduled30d > 0 ? Math.min(100, Math.round((done30d / scheduled30d) * 100)) : null;
  const cadence30dPerWeek = round1((done30d / 30) * 7);
  const cadenceAllPerWeek =
    totalCompletions > 0 && spanDays >= 7 ? round1((totalCompletions / spanDays) * 7) : null;

  // Scope check-in readings to at least the last 90 days (or back to the quest's earliest activity).
  const minLookbackIso = addDays(todayIso, -89);
  const corrStartIso = earliest < minLookbackIso ? earliest : minLookbackIso;

  // Deduplicate by YYYY-MM-DD (latest entry wins if duplicate dates exist).
  const readingByDate = new Map<string, Partial<Record<MeasureId, number>>>();
  for (const reading of checkInHistory) {
    const d = reading.date.slice(0, 10);
    if (d < corrStartIso || d > todayIso) continue;
    readingByDate.set(d, reading.measures);
  }

  let correlationDoneDays = 0;
  let correlationNotDoneDays = 0;
  for (const d of readingByDate.keys()) {
    if (doneSet.has(d)) correlationDoneDays += 1;
    else correlationNotDoneDays += 1;
  }

  const correlations: QuestMeasureCorrelation[] = [];
  if (
    maxCorrelations > 0 &&
    readingByDate.size >= CORRELATION_MIN_TOTAL &&
    correlationDoneDays >= CORRELATION_MIN_GROUP &&
    correlationNotDoneDays >= CORRELATION_MIN_GROUP
  ) {
    for (const meta of MEASURE_META) {
      const doneVals: number[] = [];
      const notDoneVals: number[] = [];
      const pairs: { done: 0 | 1; y: number }[] = [];

      for (const [d, measures] of readingByDate.entries()) {
        const val = measures[meta.id];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        const isDone = doneSet.has(d);
        if (isDone) doneVals.push(val);
        else notDoneVals.push(val);
        pairs.push({ done: isDone ? 1 : 0, y: val });
      }

      if (
        pairs.length < CORRELATION_MIN_TOTAL ||
        doneVals.length < CORRELATION_MIN_GROUP ||
        notDoneVals.length < CORRELATION_MIN_GROUP
      ) {
        continue;
      }

      const r = pearsonBinary(pairs);
      if (r === null) continue;

      const meanDone = doneVals.reduce((acc, v) => acc + v, 0) / doneVals.length;
      const meanNotDone = notDoneVals.reduce((acc, v) => acc + v, 0) / notDoneVals.length;
      const delta = round1(meanDone - meanNotDone);
      const roundedR = round2(r);

      if (Math.abs(roundedR) < CORRELATION_MIN_ABS_R && Math.abs(delta) < CORRELATION_MIN_ABS_DELTA) {
        continue;
      }

      correlations.push({
        measureId: meta.id,
        label: meta.label,
        element: meta.element,
        meanWhenDone: round1(meanDone),
        meanWhenNotDone: round1(meanNotDone),
        delta,
        r: roundedR,
        doneDays: doneVals.length,
        notDoneDays: notDoneVals.length,
        totalDays: pairs.length,
      });
    }
  }

  correlations.sort((a, b) => {
    const byR = Math.abs(b.r) - Math.abs(a.r);
    if (Math.abs(byR) > 0.01) return byR;
    return Math.abs(b.delta) - Math.abs(a.delta);
  });

  return {
    cells,
    totalCompletions,
    done30d,
    scheduled30d,
    missed30d,
    rate30d,
    cadence30dPerWeek,
    cadenceAllPerWeek,
    streak: habitStreak(quest, todayIso),
    lastDoneIso,
    topCorrelations: correlations.slice(0, maxCorrelations),
    correlationWindowDays: readingByDate.size,
    correlationDoneDays,
    correlationNotDoneDays,
  };
}
