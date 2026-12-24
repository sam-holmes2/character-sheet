import type { ActivityMenuItem, ActivityMenuWindow, JournalEntry } from './types';

/** The one menu that may remind the player and guess when they rest. Its id is stored on every sheet. */
export const WIND_DOWN_MENU_ID = 'night-winddown';

/**
 * The same few general ideas for everyone. They wait in the picker: nothing opens or notifies until the
 * player's own menu sets autoPopup. A person's own activities and bedtime belong on their sheet, never here.
 */
export const DEFAULT_ACTIVITY_MENUS: ActivityMenuWindow[] = [
  {
    id: WIND_DOWN_MENU_ID,
    title: 'Evening ideas',
    subtitle: 'A few things to try, or add your own',
    startTime: '19:00',
    endTime: '22:00',
    enabled: true,
    autoPopup: false,
    activities: [
      { id: 'idea-call', title: 'Call a friend', durationMins: 20 },
      { id: 'idea-read', title: 'Read something', durationMins: 20 },
      { id: 'idea-bath', title: 'Bath or shower', durationMins: 20 },
      { id: 'idea-tidy', title: 'Tidy one small thing', durationMins: 10 },
      { id: 'idea-tomorrow', title: 'Get tomorrow ready', durationMins: 10 },
    ],
  },
];

/** The wind-down this sheet's player chose to have come to them, if any. */
export function ownWindDown(menus: readonly ActivityMenuWindow[]): ActivityMenuWindow | undefined {
  return menus.find((m) => m.id === WIND_DOWN_MENU_ID && m.enabled && m.autoPopup);
}

/** Fingerprint of a menu's whole content, so any edit at all makes it a different menu. */
export function menuFingerprint(m: ActivityMenuWindow): string {
  const text = JSON.stringify([
    m.id, m.title, m.subtitle ?? null, m.startTime, m.endTime, m.daysOfWeek ?? null, m.enabled, m.autoPopup,
    m.activities.map((a) => [a.id, a.title, a.note ?? null, a.durationMins ?? null]),
  ]);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/** The menu shipped up to 2.0.4 was one person's evening. Kept only as a fingerprint, to retire it. */
const RETIRED_MENU = '05e3bac998d9badd';

/** Swaps in the general menu only where the retired one was never changed. Anything edited stays. */
export function withoutRetiredMenu(menus: ActivityMenuWindow[]): ActivityMenuWindow[] {
  return menus.map((m) => (menuFingerprint(m) === RETIRED_MENU ? structuredClone(DEFAULT_ACTIVITY_MENUS[0]!) : m));
}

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
  const active = menus.filter(
    (menu) => menu.enabled && isTimeInWindow(now, menu.startTime, menu.endTime, menu.daysOfWeek),
  );
  // Ideas meant for this hour come before a list that is always open.
  return [...active.filter((m) => !isAlwaysOpen(m)), ...active.filter(isAlwaysOpen)];
}

const isAlwaysOpen = (menu: ActivityMenuWindow) => menu.startTime === menu.endTime;

/** The window to announce on the sheet right now. A list that is always open is never news. */
export const announcedWindowTitle = (menus: readonly ActivityMenuWindow[], now: Date = new Date()): string | null =>
  getActiveActivityWindows(menus, now).find((m) => !isAlwaysOpen(m))?.title ?? null;

/**
 * Stable key for one occurrence of a window: the local date the window opened.
 * An overnight 23:00 -> 04:00 window keeps Saturday's key at Sunday 01:30, so a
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
