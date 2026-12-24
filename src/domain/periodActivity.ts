/**
 * Story Journal (CS-34): what a period held, split into Objective (what happened: tracked mode
 * time, workouts, rest, completed quests, timeline events) and Subjective (how it felt: the
 * 4-Element Check-in and its notes). Pure; reads only the sheet.
 */
import { dayOf } from './localDay';
import { addDays } from './recurrence';
import { minutesByMode, modeSegments, type ModeId } from './modeInference';
import type { SheetV2, MeasureId, TimelineEvent } from './types';
import { isWorkoutDone } from './workout';

/** The 4-Element Check-in, in element order (Air, Fire, Earth, Water), named by class role as in Check-in. */
export const FOUR_ELEMENTS: readonly { id: MeasureId; label: string; color: string }[] = [
  { id: 'clarity', label: 'Lead', color: '#9ecae8' },
  { id: 'energy', label: 'DPS', color: '#f08b5a' },
  { id: 'health', label: 'Tank', color: '#7fc26b' },
  { id: 'connection', label: 'Support', color: '#5fb0d6' },
];

export interface PeriodActivity {
  start: string;
  end: string;
  objective: {
    modeMinutes: { mode: ModeId; minutes: number }[];
    workouts: number;
    restMinutes: number;
    questsCompleted: { title: string; count: number }[];
    questCompletions: number;
    events: TimelineEvent[];
  };
  subjective: {
    checkIns: number;
    elements: { id: MeasureId; label: string; color: string; mean: number | null }[];
    notes: { date: string; note: string }[];
  };
}

const inWindow = (iso: string | undefined, start: string, end: string) => !!iso && dayOf(iso) >= start && dayOf(iso) <= end;
const localMs = (iso: string) => new Date(`${iso}T00:00:00`).getTime();

export function periodActivity(sheet: SheetV2, start: string, end: string, nowMs = Date.now()): PeriodActivity {
  const fromMs = localMs(start);
  const toMs = Math.min(nowMs, localMs(addDays(end, 1)));
  const minutes = minutesByMode(modeSegments(sheet.modeLog ?? [], fromMs, toMs));
  const modeMinutes = (Object.entries(minutes) as [ModeId, number][])
    .filter(([mode, m]) => m > 0 && mode !== 'Sleep')
    .sort((a, b) => b[1] - a[1])
    .map(([mode, m]) => ({ mode, minutes: m }));

  const restMinutes = (sheet.restLog ?? [])
    .filter((r) => inWindow(r.startedAt, start, end))
    .reduce((sum, r) => {
      const mins = r.minutes ?? (r.endedAt ? Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000) : 0);
      return sum + (Number.isFinite(mins) && mins > 0 ? mins : 0);
    }, 0);

  const questsCompleted = sheet.quests
    .map((q) => ({ title: q.title, count: q.completedDates.filter((d) => inWindow(d, start, end)).length }))
    .filter((q) => q.count > 0)
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));

  const events = sheet.story.timelineEvents
    .filter((e) => (e.endDate ? e.date <= end && e.endDate >= start : inWindow(e.date, start, end)))
    .sort((a, b) => a.date.localeCompare(b.date));

  const readings = sheet.checkInHistory.filter((r) => inWindow(r.date, start, end));
  const elements = FOUR_ELEMENTS.map((el) => {
    const xs = readings.map((r) => r.measures[el.id]).filter((v): v is number => typeof v === 'number');
    return { ...el, mean: xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null };
  });

  return {
    start,
    end,
    objective: {
      modeMinutes,
      workouts: (sheet.workoutLog ?? []).filter((w) => isWorkoutDone(w) && inWindow(w.date, start, end)).length,
      restMinutes,
      questsCompleted,
      questCompletions: questsCompleted.reduce((a, q) => a + q.count, 0),
      events,
    },
    subjective: {
      checkIns: readings.length,
      elements,
      notes: readings
        .filter((r) => r.note?.trim())
        .map((r) => ({ date: r.date.slice(0, 10), note: r.note!.trim() }))
        .sort((a, b) => b.date.localeCompare(a.date)),
    },
  };
}

export function formatMinutes(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
