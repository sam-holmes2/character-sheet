/**
 * CS-72 / CS-73: Pure domain model for the GitHub-style Regular quests heatmap in Stats.
 *
 * Uses a normalised `0..100` intensity scale (`number | null` where `null` = unscheduled
 * or no entry, `0` = missed, `70` = completed late, `100` = done on time) so binary
 * recurring quests work today and graded/numeric habits slot in without UI rework.
 */
import { questStreak } from './questSchedule';
import { addDays, occursOn } from './recurrence';
import type { Quest } from './types';
import { BJJ_RE, nextWorkoutDay, type WorkoutDay, type WorkoutSession } from './workout';

export type HabitHeatmapRange = '30d' | '90d' | '180d' | 'all';
export type HabitHeatmapMode = 'timeline' | 'calendar';
export type HabitCellStatus = 'done' | 'late' | 'missed' | 'pending' | 'unscheduled';
export type HabitIntensityTier = 'empty' | 'pending' | 'missed' | 'low' | 'mid' | 'high' | 'full' | 'late';
export type HabitGroupId = 'Move' | 'Recharge' | 'Art' | 'Home & Admin' | 'Other';

export const HABIT_GROUP_ORDER: readonly HabitGroupId[] = [
  'Move',
  'Recharge',
  'Art',
  'Home & Admin',
  'Other',
];

export interface HabitCell {
  dateIso: string;
  /** Normalised `0..100` intensity score (`null` when unscheduled or missing). */
  intensity: number | null;
  status: HabitCellStatus;
  scheduled: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

export interface HabitRow {
  /** Stable row key (`quest.id`, or `${quest.id}:push` / `${quest.id}:pull` for split strength rows). */
  id: string;
  quest: Quest;
  shortTitle: string;
  fullTitle: string;
  group: HabitGroupId;
  priority: 1 | 2 | 3 | 4 | 5;
  cells: HabitCell[];
  completedCount: number;
  lateCount: number;
  missedCount: number;
  scheduledCount: number;
  /** Mean `0..100` intensity across scored (non-null) days in the window, or `null`. */
  averageIntensity: number | null;
  streak: number;
  lastDoneIso: string | null;
}

export interface HabitGroup {
  id: HabitGroupId;
  label: string;
  rows: HabitRow[];
  totalLogged: number;
}

export interface HabitHeatmapSummary {
  totalLogged: number;
  totalMissed: number;
  activeHabits: number;
  doneToday: number;
  overallAverageIntensity: number | null;
}

export interface HabitHeatmapModel extends HabitHeatmapSummary {
  dates: string[];
  rows: HabitRow[];
}

const RANGE_DAYS: Record<Exclude<HabitHeatmapRange, 'all'>, number> = {
  '30d': 30,
  '90d': 90,
  '180d': 180,
};

function weekdayOf(dateIso: string): number {
  return new Date(`${dateIso}T12:00:00Z`).getUTCDay();
}

export function clampIntensity(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/** Whether a regular quest represents the combined Push / Pull strength quest. */
export function isCombinedStrengthQuest(quest: Pick<Quest, 'id' | 'kind' | 'title'>): boolean {
  if (quest.kind !== 'regular' || BJJ_RE.test(quest.title)) return false;
  if (quest.id === 'push') return true;
  return /\bpush\b/i.test(quest.title) && /\bpull\b/i.test(quest.title);
}

/** Derive a concise minimal label for a regular quest row while keeping the full title in tooltips. */
export function habitShortTitle(title: string): string {
  const raw = title.trim();
  if (!raw) return 'Untitled';

  let short = raw
    .replace(/^(?:train|do|go to|take|play|book|charge|listen to|review|practice|write|read|clean|walk)\s+/i, '')
    .replace(/^(?:a|an|the|my)\s+/i, '')
    .replace(/\s+(?:session|routine|workout|order|practice)$/i, '')
    .replace(/\s+for\s+the\s+week$/i, '')
    .replace(/\s*\(push\s*\/\s*pull\)\s*$/i, '')
    .trim();

  if (!short) return raw;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/** Classify a regular quest into a heatmap group from labels and generic domain keywords. */
export function habitGroupOf(quest: Pick<Quest, 'id' | 'title' | 'labels'>): HabitGroupId {
  const labels = (quest.labels ?? []).map((l) => l.trim().toLowerCase());
  if (labels.some((l) => l === 'movement' || l === 'move' || l === 'fitness')) return 'Move';
  if (labels.some((l) => l === 'recharge' || l === 'rest' || l === 'recovery' || l === 'sleep')) return 'Recharge';
  if (labels.some((l) => l === 'art' || l === 'creative' || l === 'music' || l === 'writing')) return 'Art';
  if (labels.some((l) => l === 'home' || l === 'money' || l === 'admin' || l === 'health')) return 'Home & Admin';

  const text = `${quest.id} ${quest.title}`;
  if (/\b(bjj|jiu[- ]?jitsu|strength|push|pull|lift|workout|mobility|flexibility|stretch|cardio|run|swim|gym|exercise|walk)\b/i.test(text)) {
    return 'Move';
  }
  if (/\b(yoga|nap|wind[- ]?down|meditat\w*|breath\w*|rest|sleep|journal\w*|reflect\w*)\b/i.test(text)) {
    return 'Recharge';
  }
  if (/\b(writ\w*|paint\w*|draw\w*|sketch\w*|music|guitar|piano|read\w*|craft\w*)\b/i.test(text)) {
    return 'Art';
  }
  if (/\b(clean|tidy|errand|laundry|dishes|bills?|budget|admin|maintenance|grocer|cook|renew|review|tax)\b/i.test(text) || labels.length > 0) {
    return 'Home & Admin';
  }
  return 'Other';
}

/** Whether `quest` is scheduled on `dateIso` (CS-28 recurrence or legacy `daysOfWeek`). */
export function isHabitScheduledOn(quest: Quest, dateIso: string): boolean {
  if (quest.dateOverrides?.[dateIso] === 'skip') return false;
  if (quest.recurrence) {
    if (quest.recurrence.afterCompletion) {
      return quest.nextDue === dateIso || quest.completedDates.includes(dateIso);
    }
    return occursOn(quest.recurrence, dateIso);
  }
  if (quest.daysOfWeek?.length) {
    return quest.daysOfWeek.includes(weekdayOf(dateIso));
  }
  return false;
}

/** Current consecutive-completion streak for both CS-28 recurring and legacy habits. */
export function habitStreak(quest: Quest, todayIso: string): number {
  if (quest.recurrence) return questStreak(quest, todayIso);
  const done = new Set(quest.completedDates);
  if (done.size === 0) return 0;

  let streak = 0;
  let cursor = todayIso;
  if (quest.daysOfWeek?.length) {
    const days = new Set(quest.daysOfWeek);
    for (let i = 0; i < 730; i += 1) {
      if (days.has(weekdayOf(cursor))) {
        if (done.has(cursor)) streak += 1;
        else if (cursor !== todayIso) break;
      }
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  for (let i = 0; i < 730; i += 1) {
    if (done.has(cursor)) streak += 1;
    else if (cursor !== todayIso) break;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** Select all top-level habits (`kind === 'regular'`), ordered P1 -> P5 then most recently active. */
export function selectHabitQuests(quests: readonly Quest[]): Quest[] {
  return quests
    .filter((q) => q.kind === 'regular' && !q.parentId)
    .slice()
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const aLast = a.completedDates.length ? a.completedDates[a.completedDates.length - 1]! : '';
      const bLast = b.completedDates.length ? b.completedDates[b.completedDates.length - 1]! : '';
      const byRecent = bLast.localeCompare(aLast);
      if (byRecent !== 0) return byRecent;
      const byCount = b.completedDates.length - a.completedDates.length;
      if (byCount !== 0) return byCount;
      return a.title.localeCompare(b.title);
    });
}

/** Build the ordered `YYYY-MM-DD` date axis ending on `todayIso`. */
export function buildHeatmapDates(
  habits: readonly Quest[],
  todayIso: string,
  range: HabitHeatmapRange,
  workoutLog?: readonly WorkoutSession[],
): string[] {
  let startIso: string;
  if (range === 'all') {
    let earliest = todayIso;
    for (const h of habits) {
      for (const d of h.completedDates) {
        if (d < earliest) earliest = d;
      }
      for (const d of Object.keys(h.completionStatus ?? {})) {
        if (d < earliest) earliest = d;
      }
      if (h.recurrence?.anchor && h.recurrence.anchor < earliest) {
        earliest = h.recurrence.anchor;
      }
    }
    for (const s of workoutLog ?? []) {
      if (s.finishedAt && s.date < earliest) earliest = s.date;
    }
    const maxLookback = addDays(todayIso, -730);
    if (earliest < maxLookback) earliest = maxLookback;
    if (earliest === todayIso) earliest = addDays(todayIso, -29);
    startIso = earliest;
  } else {
    startIso = addDays(todayIso, -(RANGE_DAYS[range] - 1));
  }

  const dates: string[] = [];
  let cursor = startIso;
  while (cursor <= todayIso) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return dates;
}

/** Evaluate one habit on one calendar day into the normalised `0..100 | null` cell model. */
export function habitCellAt(
  quest: Quest,
  dateIso: string,
  todayIso: string,
  doneSet?: ReadonlySet<string>,
): HabitCell {
  const dow = weekdayOf(dateIso);
  const scheduled = isHabitScheduledOn(quest, dateIso);
  const statusEntry = quest.completionStatus?.[dateIso];
  const isDone = doneSet ? doneSet.has(dateIso) : quest.completedDates.includes(dateIso);
  const isToday = dateIso === todayIso;
  const isWeekend = dow === 0 || dow === 6;

  let intensity: number | null = null;
  let status: HabitCellStatus = 'unscheduled';

  if (statusEntry === 'late') {
    intensity = 70;
    status = 'late';
  } else if (isDone || statusEntry === 'on_time') {
    intensity = 100;
    status = 'done';
  } else if (statusEntry === 'missed') {
    intensity = 0;
    status = 'missed';
  } else if (isToday && scheduled) {
    intensity = null;
    status = 'pending';
  }

  return { dateIso, intensity, status, scheduled, isToday, isWeekend };
}

/** Map a normalised `0..100` score (plus status) to a discrete visual tier. */
export function intensityTier(
  intensity: number | null,
  status: HabitCellStatus = 'unscheduled',
): HabitIntensityTier {
  const clamped = clampIntensity(intensity);
  if (clamped === null) return status === 'pending' ? 'pending' : 'empty';
  if (clamped <= 0 || status === 'missed') return 'missed';
  if (status === 'late') return 'late';
  if (clamped >= 85) return 'full';
  if (clamped >= 55) return 'high';
  if (clamped >= 25) return 'mid';
  return 'low';
}

/** Continuous colour styling for any `0..100 | null` score, ready for graded/numeric habits. */
export function habitCellStyle(cell: Pick<HabitCell, 'intensity' | 'status' | 'scheduled'>): {
  background: string;
  borderColor: string;
} {
  const tier = intensityTier(cell.intensity, cell.status);
  if (tier === 'pending') {
    return { background: 'rgba(212, 169, 72, 0.16)', borderColor: 'rgba(212, 169, 72, 0.65)' };
  }
  if (tier === 'empty') {
    return cell.scheduled
      ? { background: 'rgba(255, 255, 255, 0.045)', borderColor: 'rgba(212, 169, 72, 0.18)' }
      : { background: 'rgba(255, 255, 255, 0.025)', borderColor: 'rgba(255, 255, 255, 0.07)' };
  }
  if (tier === 'missed') {
    return { background: 'rgba(196, 74, 74, 0.44)', borderColor: 'rgba(218, 92, 92, 0.72)' };
  }
  if (tier === 'late') {
    return { background: 'rgba(224, 158, 54, 0.78)', borderColor: 'rgba(240, 184, 84, 0.88)' };
  }
  const score = clampIntensity(cell.intensity) ?? 100;
  const fillAlpha = Math.round((0.26 + (score / 100) * 0.68) * 100) / 100;
  const edgeAlpha = Math.round((0.38 + (score / 100) * 0.52) * 100) / 100;
  return {
    background: `rgba(94, 198, 126, ${fillAlpha})`,
    borderColor: `rgba(128, 224, 156, ${edgeAlpha})`,
  };
}

interface RowSpec {
  id: string;
  quest: Quest;
  shortTitle: string;
  fullTitle: string;
  group: HabitGroupId;
}

function buildSplitWorkoutQuest(
  base: Quest,
  day: WorkoutDay,
  todayIso: string,
  nextDay: WorkoutDay,
  workoutLog: readonly WorkoutSession[] | undefined,
): Quest {
  const dayDates = [
    ...new Set(
      (workoutLog ?? [])
        .filter((s) => s.finishedAt && s.day === day)
        .map((s) => s.date),
    ),
  ].sort();

  const completionStatus: Record<string, 'on_time' | 'late'> = {};
  for (const d of dayDates) {
    if (base.completionStatus?.[d] === 'late') completionStatus[d] = 'late';
  }

  const scheduledToday = isHabitScheduledOn(base, todayIso) && nextDay === day;
  return {
    ...base,
    completedDates: dayDates,
    completionStatus: Object.keys(completionStatus).length > 0 ? completionStatus : undefined,
    daysOfWeek: undefined,
    recurrence: undefined,
    nextDue: scheduledToday ? todayIso : undefined,
    ...(scheduledToday ? { recurrence: { freq: 'daily', interval: 1, anchor: todayIso, afterCompletion: true } } : {}),
  };
}

function expandHabitRowSpecs(
  habits: readonly Quest[],
  todayIso: string,
  workoutLog: readonly WorkoutSession[] | undefined,
): RowSpec[] {
  const nextDay = nextWorkoutDay(workoutLog);
  const out: RowSpec[] = [];

  for (const quest of habits) {
    if (isCombinedStrengthQuest(quest)) {
      const pushLabel = 'Push';
      const pullLabel = 'Pull';
      out.push({
        id: `${quest.id}:push`,
        quest: buildSplitWorkoutQuest(quest, 'push', todayIso, nextDay, workoutLog),
        shortTitle: pushLabel,
        fullTitle: `${pushLabel} · ${quest.title}`,
        group: 'Move',
      });
      out.push({
        id: `${quest.id}:pull`,
        quest: buildSplitWorkoutQuest(quest, 'pull', todayIso, nextDay, workoutLog),
        shortTitle: pullLabel,
        fullTitle: `${pullLabel} · ${quest.title}`,
        group: 'Move',
      });
      continue;
    }

    out.push({
      id: quest.id,
      quest,
      shortTitle: habitShortTitle(quest.title),
      fullTitle: quest.title,
      group: habitGroupOf(quest),
    });
  }

  return out;
}

function buildRowFromSpec(spec: RowSpec, dates: readonly string[], todayIso: string): HabitRow {
  const { quest } = spec;
  const doneSet = new Set(quest.completedDates);
  const cells = dates.map((d) => habitCellAt(quest, d, todayIso, doneSet));
  let completedCount = 0;
  let lateCount = 0;
  let missedCount = 0;
  let scheduledCount = 0;
  let rowSum = 0;
  let rowScored = 0;
  let lastDoneIso: string | null = null;

  for (const c of cells) {
    if (c.scheduled) scheduledCount += 1;
    if (c.status === 'done') {
      completedCount += 1;
      lastDoneIso = c.dateIso;
    } else if (c.status === 'late') {
      completedCount += 1;
      lateCount += 1;
      lastDoneIso = c.dateIso;
    } else if (c.status === 'missed') {
      missedCount += 1;
    }
    if (c.intensity !== null) {
      rowSum += c.intensity;
      rowScored += 1;
    }
  }

  const overallLastDone = quest.completedDates.length
    ? [...quest.completedDates].sort().at(-1) ?? null
    : lastDoneIso;

  return {
    id: spec.id,
    quest,
    shortTitle: spec.shortTitle,
    fullTitle: spec.fullTitle,
    group: spec.group,
    priority: quest.priority,
    cells,
    completedCount,
    lateCount,
    missedCount,
    scheduledCount,
    averageIntensity: rowScored > 0 ? Math.round(rowSum / rowScored) : null,
    streak: habitStreak(quest, todayIso),
    lastDoneIso: overallLastDone,
  };
}

/** Recompute summary KPIs across an arbitrary subset of rows (e.g. visible non-hidden rows). */
export function summarizeHabitRows(rows: readonly HabitRow[]): HabitHeatmapSummary {
  let totalLogged = 0;
  let totalMissed = 0;
  let activeHabits = 0;
  let doneToday = 0;
  let scoredSum = 0;
  let scoredCount = 0;

  for (const row of rows) {
    totalLogged += row.completedCount;
    totalMissed += row.missedCount;
    if (row.completedCount > 0 || row.missedCount > 0) activeHabits += 1;
    for (const cell of row.cells) {
      if (cell.intensity !== null) {
        scoredSum += cell.intensity;
        scoredCount += 1;
      }
      if (cell.isToday && (cell.status === 'done' || cell.status === 'late')) {
        doneToday += 1;
      }
    }
  }

  return {
    totalLogged,
    totalMissed,
    activeHabits,
    doneToday,
    overallAverageIntensity: scoredCount > 0 ? Math.round(scoredSum / scoredCount) : null,
  };
}

/** Group heatmap rows into canonical categories while preserving P1 -> P5 order inside each group. */
export function groupHabitRows(rows: readonly HabitRow[]): HabitGroup[] {
  const byGroup = new Map<HabitGroupId, HabitRow[]>();
  for (const row of rows) {
    const list = byGroup.get(row.group);
    if (list) list.push(row);
    else byGroup.set(row.group, [row]);
  }

  const groups: HabitGroup[] = [];
  for (const id of HABIT_GROUP_ORDER) {
    const members = byGroup.get(id);
    if (!members || members.length === 0) continue;
    groups.push({
      id,
      label: id,
      rows: members,
      totalLogged: members.reduce((acc, r) => acc + r.completedCount, 0),
    });
  }
  return groups;
}

/** Build the complete shared-timeline regular quests heatmap model. */
export function buildHabitHeatmap(
  quests: readonly Quest[],
  todayIso: string,
  range: HabitHeatmapRange = 'all',
  workoutLog?: readonly WorkoutSession[],
): HabitHeatmapModel {
  const habits = selectHabitQuests(quests);
  const dates = buildHeatmapDates(habits, todayIso, range, workoutLog);
  const specs = expandHabitRowSpecs(habits, todayIso, workoutLog);
  const rows = specs.map((spec) => buildRowFromSpec(spec, dates, todayIso));

  return {
    dates,
    rows,
    ...summarizeHabitRows(rows),
  };
}

/**
 * Group a row's daily cells into Monday-first 7-row week columns (`Mon = 0 .. Sun = 6`)
 * for the optional compact per-habit GitHub calendar grid view.
 */
export function buildHabitCalendarWeeks(cells: readonly HabitCell[]): (HabitCell | null)[][] {
  if (cells.length === 0) return [];
  const monIndex = (iso: string) => (weekdayOf(iso) + 6) % 7;
  const weeks: (HabitCell | null)[][] = [];
  let week: (HabitCell | null)[] = new Array(7).fill(null);

  const firstOffset = monIndex(cells[0]!.dateIso);
  let slot = firstOffset;
  for (const cell of cells) {
    week[slot] = cell;
    slot += 1;
    if (slot === 7) {
      weeks.push(week);
      week = new Array(7).fill(null);
      slot = 0;
    }
  }
  if (slot > 0) weeks.push(week);
  return weeks;
}
