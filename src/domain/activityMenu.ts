import type { ActivityMenuItem, ActivityMenuWindow, JournalEntry } from './types';

export const DEFAULT_ACTIVITY_MENUS: ActivityMenuWindow[] = [
  {
    id: 'night-winddown',
    title: 'No-Screen Wind-Down',
    subtitle: 'After 10:30pm — step away from screens',
    startTime: '22:30',
    endTime: '04:00',
    enabled: true,
    autoPopup: true,
    activities: [
      {
        id: 'act-painting',
        title: 'Sketching or Craft',
        note: 'Pencil, watercolour or hands-on craft',
        durationMins: 25,
      },
      {
        id: 'act-music',
        title: 'Listening to Music',
        note: 'Slow album or acoustic set',
        durationMins: 15,
      },
      {
        id: 'act-stretch',
        title: 'Stretching',
        note: 'Floor unwind before bed',
        durationMins: 15,
      },
      {
        id: 'act-reading',
        title: 'Reading',
        note: 'Paper book by warm lamp',
        durationMins: 25,
      },
      {
        id: 'act-journaling',
        title: 'Paper Journal',
        note: 'Pen on paper, zero screens',
        durationMins: 15,
      },
    ],
  },
];

export function parseHHMM(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }
  return hours * 60 + minutes;
}

export function isTimeInWindow(
  now: Date,
  startTime: string,
  endTime: string,
  daysOfWeek?: readonly number[],
): boolean {
  const start = parseHHMM(startTime);
  const end = parseHHMM(endTime);
  if (start === null || end === null) return false;

  const mins = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();

  if (start === end) {
    return daysOfWeek?.length ? daysOfWeek.includes(today) : true;
  }

  if (start < end) {
    if (mins < start || mins >= end) return false;
    return daysOfWeek?.length ? daysOfWeek.includes(today) : true;
  }

  // Overnight wrap (e.g. 22:30 -> 04:00): post-midnight leg belongs to yesterday's start day.
  if (mins >= start) {
    return daysOfWeek?.length ? daysOfWeek.includes(today) : true;
  }
  if (mins < end) {
    const startDay = daysOfWeek?.length ? (today + 6) % 7 : today;
    return daysOfWeek?.length ? daysOfWeek.includes(startDay) : true;
  }
  return false;
}

export function getActiveActivityWindows(
  menus: readonly ActivityMenuWindow[],
  now: Date = new Date(),
): ActivityMenuWindow[] {
  return menus.filter(
    (menu) => menu.enabled && isTimeInWindow(now, menu.startTime, menu.endTime, menu.daysOfWeek),
  );
}

/**
 * Stable key for one occurrence of a window: the local date the window opened.
 * An overnight 22:30 -> 04:00 window keeps Saturday's key at Sunday 01:30, so a
 * dismissal before midnight is not undone when the calendar day rolls over.
 */
export function getWindowOccurrenceKey(
  menu: Pick<ActivityMenuWindow, 'id' | 'startTime' | 'endTime'>,
  now: Date,
): string {
  const start = parseHHMM(menu.startTime);
  const end = parseHHMM(menu.endTime);
  const mins = now.getHours() * 60 + now.getMinutes();
  const opened = new Date(now);
  if (start !== null && end !== null && start > end && mins < end) {
    opened.setDate(opened.getDate() - 1);
  }
  const y = opened.getFullYear();
  const m = String(opened.getMonth() + 1).padStart(2, '0');
  const d = String(opened.getDate()).padStart(2, '0');
  return `${menu.id}-${y}-${m}-${d}`;
}

export interface CurrentActivity {
  title: string;
  startedAt: Date;
  endsAt: Date;
  /** 0..1 share of the planned duration still left. */
  remainingFraction: number;
}

/** Fallback length when an activity has no planned duration. */
export const DEFAULT_ACTIVITY_MINS = 60;

/** The activity most recently switched to, while its planned time is still running. */
export function getCurrentActivity(
  journal: readonly JournalEntry[],
  now: Date = new Date(),
): CurrentActivity | null {
  for (let i = journal.length - 1; i >= 0; i -= 1) {
    const act = journal[i]?.activity;
    if (!act) continue;
    const startedAt = new Date(act.startedAt);
    if (!Number.isFinite(startedAt.getTime())) return null;
    const mins = act.durationMins ?? DEFAULT_ACTIVITY_MINS;
    const endsAt = new Date(startedAt.getTime() + mins * 60_000);
    if (now < startedAt || now >= endsAt) return null;
    return {
      title: act.title,
      startedAt,
      endsAt,
      remainingFraction: (endsAt.getTime() - now.getTime()) / (mins * 60_000),
    };
  }
  return null;
}

export interface RecommendedActivity {
  windowId: string;
  windowTitle: string;
  item: ActivityMenuItem;
}

/** Activities from every window open right now, in window order: the "what do I do now?" list. */
export function getRecommendedActivities(
  menus: readonly ActivityMenuWindow[],
  now: Date = new Date(),
): RecommendedActivity[] {
  return getActiveActivityWindows(menus, now).flatMap((win) =>
    win.activities.map((item) => ({ windowId: win.id, windowTitle: win.title, item })),
  );
}
