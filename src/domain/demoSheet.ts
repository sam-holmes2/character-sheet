import steve from './demo/steve.json';
import { normalizeV2 } from './importV1';
import type { SheetV2 } from './types';
import type { WorkoutPlan } from './workout';

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function shiftString(s: string, days: number): string {
  if (DATE.test(s)) return new Date(Date.parse(`${s}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  if (DATE_TIME.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? s : new Date(ms + days * DAY_MS).toISOString();
  }
  return s;
}

/** Moves every date (values and date keys) by whole days, so the story keeps its shape. */
export function shiftDates<T>(value: T, days: number): T {
  if (typeof value === 'string') return shiftString(value, days) as T;
  if (Array.isArray(value)) return value.map((v) => shiftDates(v, days)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [shiftString(k, days), shiftDates(v, days)]),
    ) as T;
  }
  return value;
}

/** Steve's home routine, so the demo can show a workout being logged. */
const STEVE_WORKOUTS: WorkoutPlan = {
  routines: {
    warmup: [{ key: 'warmup:arm-circles', name: 'Arm circles' }],
    pull: [
      { key: 'pull:chin-ups', name: 'Chin-ups' },
      { key: 'pull:backpack-rows', name: 'Backpack rows', weight: '10kg' },
    ],
    push: [
      { key: 'push:squats', name: 'Squats' },
      { key: 'push:lunges', name: 'Lunges' },
    ],
    cooldown: [{ key: 'cooldown:doorway-stretch', name: 'Doorway stretch' }],
  },
  liftsPerWeek: 2,
  dayNames: { pull: 'Upper body', push: 'Legs' },
};

/** The fictional Steve example, moved so his latest day is today. Shown until a device joins a real sheet. */
export function createDemoSheet(todayIso: string): SheetV2 {
  const days = Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${steve.anchor}T00:00:00Z`)) / DAY_MS);
  return { ...normalizeV2(shiftDates(steve.sheet, days) as unknown as Record<string, unknown>), workoutPlan: STEVE_WORKOUTS };
}
