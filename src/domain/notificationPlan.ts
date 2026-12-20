import { parseHHMM } from './activityMenu';
import { dueTimeForDate, isQuestDone, remindsFor, splitDoNowUpcoming } from './questSchedule';
import type { SheetV2 } from './types';

export const QUEST_NOTIFICATION_ID_BASE = 100_000;
export const QUEST_NOTIFICATION_ID_SPAN = 100_000;
export const CHECKIN_NOTIFICATION_ID = 200_001;
export const WINDDOWN_NOTIFICATION_ID = 200_002;
export const REST_TIMER_NOTIFICATION_ID = 200_003;
export const TEST_NOTIFICATION_ID = 200_004;

export type NotificationChannelId = 'cs-quests' | 'cs-checkin' | 'cs-timers';

export interface NativeNotifyPrefs {
  checkInEnabled: boolean;
  questsEnabled: boolean;
  windDownEnabled: boolean;
  restTimerEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

export const DEFAULT_NATIVE_NOTIFY_PREFS: NativeNotifyPrefs = {
  checkInEnabled: true,
  questsEnabled: true,
  windDownEnabled: true,
  restTimerEnabled: true,
  quietStart: '22:30',
  quietEnd: '08:00',
};

export function normalizeNativeNotifyPrefs(raw?: Partial<NativeNotifyPrefs> | null): NativeNotifyPrefs {
  return {
    checkInEnabled: raw?.checkInEnabled ?? DEFAULT_NATIVE_NOTIFY_PREFS.checkInEnabled,
    questsEnabled: raw?.questsEnabled ?? DEFAULT_NATIVE_NOTIFY_PREFS.questsEnabled,
    windDownEnabled: raw?.windDownEnabled ?? DEFAULT_NATIVE_NOTIFY_PREFS.windDownEnabled,
    restTimerEnabled: raw?.restTimerEnabled ?? DEFAULT_NATIVE_NOTIFY_PREFS.restTimerEnabled,
    quietStart:
      typeof raw?.quietStart === 'string' && parseHHMM(raw.quietStart) !== null
        ? raw.quietStart
        : DEFAULT_NATIVE_NOTIFY_PREFS.quietStart,
    quietEnd:
      typeof raw?.quietEnd === 'string' && parseHHMM(raw.quietEnd) !== null
        ? raw.quietEnd
        : DEFAULT_NATIVE_NOTIFY_PREFS.quietEnd,
  };
}

export type NotificationRoute =
  | { kind: 'quest'; questId: string }
  | { kind: 'checkin' }
  | { kind: 'activity-menu'; windowId?: string }
  | { kind: 'workout' };

export interface PlannedNotification {
  id: number;
  channelId: NotificationChannelId;
  title: string;
  body: string;
  atMs: number;
  route: NotificationRoute;
}

/** Reconciled IDs (quests + check-in + wind-down). Excludes active rest timers and one-off test notifications. */
export function isReconciledNotificationId(id: number): boolean {
  return (
    (id >= QUEST_NOTIFICATION_ID_BASE && id < QUEST_NOTIFICATION_ID_BASE + QUEST_NOTIFICATION_ID_SPAN) ||
    id === CHECKIN_NOTIFICATION_ID ||
    id === WINDDOWN_NOTIFICATION_ID
  );
}

export function isManagedNotificationId(id: number): boolean {
  return isReconciledNotificationId(id) || id === REST_TIMER_NOTIFICATION_ID || id === TEST_NOTIFICATION_ID;
}

/** Deterministic positive 32-bit ID in the quest band for `(questId, dateIso)`. */
export function questNotificationId(questId: string, dateIso: string): number {
  const input = `${questId}:${dateIso}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return QUEST_NOTIFICATION_ID_BASE + ((hash >>> 0) % QUEST_NOTIFICATION_ID_SPAN);
}

function localDateTimeIso(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

function localDateTimeMs(dateIso: string, hhmm: string): number | null {
  const mins = parseHHMM(hhmm);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (mins === null || !m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Math.floor(mins / 60), mins % 60, 0, 0);
  return Number.isFinite(dt.getTime()) ? dt.getTime() : null;
}

/** Shifts a timestamp landing inside quiet hours forward to `quietEnd`. */
export function shiftOutOfQuietHours(targetMs: number, quietStart: string, quietEnd: string): number {
  const start = parseHHMM(quietStart);
  const end = parseHHMM(quietEnd);
  if (start === null || end === null || start === end) return targetMs;

  const dt = new Date(targetMs);
  const mins = dt.getHours() * 60 + dt.getMinutes();
  const endH = Math.floor(end / 60);
  const endM = end % 60;

  if (start > end) {
    if (mins >= start) {
      dt.setDate(dt.getDate() + 1);
      dt.setHours(endH, endM, 0, 0);
      return dt.getTime();
    }
    if (mins < end) {
      dt.setHours(endH, endM, 0, 0);
      return dt.getTime();
    }
    return targetMs;
  }

  if (mins >= start && mins < end) {
    dt.setHours(endH, endM, 0, 0);
    return dt.getTime();
  }
  return targetMs;
}

export interface PlanNotificationOptions {
  windDownDismissedToday?: boolean;
}

const MAX_PLANNED_QUESTS = 20;

/** Pure notification schedule derived from the current sheet, user prefs, and local time. */
export function planNotifications(
  sheet: SheetV2,
  prefs: NativeNotifyPrefs,
  now: Date = new Date(),
  options: PlanNotificationOptions = {},
): PlannedNotification[] {
  const out: PlannedNotification[] = [];
  const nowMs = now.getTime();
  const nowLocal = localDateTimeIso(now);
  const todayIso = nowLocal.slice(0, 10);

  if (prefs.questsEnabled) {
    const { doNow, upcoming } = splitDoNowUpcoming(sheet.quests, nowLocal, 7);
    const seenIds = new Set<number>();
    let questCount = 0;
    for (const item of [...doNow, ...upcoming]) {
      if (questCount >= MAX_PLANNED_QUESTS) break;
      const { quest, dateIso } = item;
      const dueTime = dueTimeForDate(quest, dateIso);
      if (!remindsFor(quest) || !dueTime || !dateIso) continue;
      if (quest.dateOverrides?.[dateIso] === 'skip') continue;
      const atMs = localDateTimeMs(dateIso, dueTime);
      if (atMs === null || atMs <= nowMs) continue;
      let id = questNotificationId(quest.id, dateIso);
      while (seenIds.has(id)) {
        id = QUEST_NOTIFICATION_ID_BASE + ((id - QUEST_NOTIFICATION_ID_BASE + 1) % QUEST_NOTIFICATION_ID_SPAN);
      }
      seenIds.add(id);
      questCount += 1;
      out.push({
        id,
        channelId: 'cs-quests',
        title: quest.title,
        body: quest.nextStep || 'Quest reminder from Character Sheet',
        atMs,
        route: { kind: 'quest', questId: quest.id },
      });
    }
  }

  if (prefs.checkInEnabled && sheet.lastCheckInAt) {
    const lastMs = Date.parse(sheet.lastCheckInAt);
    const cadenceHours = sheet.headerConfig.checkInCadenceHours ?? 4;
    if (Number.isFinite(lastMs) && cadenceHours > 0) {
      const dueMs = lastMs + cadenceHours * 3_600_000;
      const atMs = shiftOutOfQuietHours(dueMs, prefs.quietStart, prefs.quietEnd);
      if (atMs > nowMs) {
        out.push({
          id: CHECKIN_NOTIFICATION_ID,
          channelId: 'cs-checkin',
          title: 'Check-in due',
          body: 'Take 30 seconds to log your measures and energy.',
          atMs,
          route: { kind: 'checkin' },
        });
      }
    }
  }

  if (prefs.windDownEnabled && !options.windDownDismissedToday) {
    const windDown = sheet.activityMenus.find((m) => m.id === 'night-winddown' && m.enabled);
    if (windDown) {
      const activityTitles = new Set(windDown.activities.map((a) => a.title));
      const loggedToday = sheet.story.journal.some(
        (j) => j.date === todayIso && j.activity && activityTitles.has(j.activity.title),
      );
      if (!loggedToday) {
        const atMs = localDateTimeMs(todayIso, windDown.startTime || '22:30');
        if (atMs !== null && atMs > nowMs) {
          out.push({
            id: WINDDOWN_NOTIFICATION_ID,
            channelId: 'cs-checkin',
            title: windDown.title,
            body: windDown.subtitle || 'Step away from screens for the night.',
            atMs,
            route: { kind: 'activity-menu', windowId: windDown.id },
          });
        }
      }
    }
  }

  return out.sort((a, b) => a.atMs - b.atMs);
}

export interface DeliveredNotificationCandidate {
  id: number;
  data?: unknown;
  extra?: unknown;
}

/**
 * Delivered notifications in the device shade that are stale against the latest sheet/prefs:
 * completed/muted/removed quests, check-ins no longer due, and logged/dismissed wind-downs.
 */
export function findStaleDeliveredNotifications<T extends DeliveredNotificationCandidate>(
  delivered: readonly T[],
  sheet: SheetV2,
  prefs: NativeNotifyPrefs,
  now: Date = new Date(),
  options: PlanNotificationOptions = {},
): T[] {
  const nowMs = now.getTime();
  const todayIso = localDateTimeIso(now).slice(0, 10);
  const questsById = new Map(sheet.quests.map((q) => [q.id, q]));
  const staleTodayQuestIds = new Set<number>();

  for (const q of sheet.quests) {
    if (!prefs.questsEnabled || !remindsFor(q) || isQuestDone(q, todayIso)) {
      staleTodayQuestIds.add(questNotificationId(q.id, todayIso));
    }
  }

  let checkInNoLongerDue = !prefs.checkInEnabled;
  if (!checkInNoLongerDue && sheet.lastCheckInAt) {
    const lastMs = Date.parse(sheet.lastCheckInAt);
    const cadenceHours = sheet.headerConfig.checkInCadenceHours ?? 4;
    if (Number.isFinite(lastMs) && cadenceHours > 0) {
      checkInNoLongerDue = lastMs + cadenceHours * 3_600_000 > nowMs;
    }
  }

  const windDown = sheet.activityMenus.find((m) => m.id === 'night-winddown' && m.enabled);
  const windDownActivityTitles = new Set(windDown?.activities.map((a) => a.title) ?? []);
  const windDownLoggedToday =
    !!windDown &&
    sheet.story.journal.some((j) => j.date === todayIso && j.activity && windDownActivityTitles.has(j.activity.title));
  const windDownStale =
    !prefs.windDownEnabled || !windDown || Boolean(options.windDownDismissedToday) || windDownLoggedToday;

  return delivered.filter((n) => {
    if (!isReconciledNotificationId(n.id)) return false;
    if (n.id === CHECKIN_NOTIFICATION_ID) return checkInNoLongerDue;
    if (n.id === WINDDOWN_NOTIFICATION_ID) return windDownStale;
    if (!prefs.questsEnabled) return true;
    const payload = (n.data ?? n.extra) as Record<string, unknown> | undefined;
    if (payload && payload.kind === 'quest' && typeof payload.questId === 'string') {
      const quest = questsById.get(payload.questId);
      return !quest || !remindsFor(quest) || isQuestDone(quest, todayIso);
    }
    return staleTodayQuestIds.has(n.id);
  });
}
