import { ownWindDown, parseHHMM } from './activityMenu';
import { dueTimeForDate, isQuestDone, openDates, remindsFor } from './questSchedule';
import { mentionsSensitive } from './egress';
import type { SheetV2 } from './types';

export const QUEST_NOTIFICATION_ID_BASE = 100_000;
export const QUEST_NOTIFICATION_ID_SPAN = 100_000;
export const CHECKIN_NOTIFICATION_ID = 200_001;
export const WINDDOWN_NOTIFICATION_ID = 200_002;
export const REST_TIMER_NOTIFICATION_ID = 200_003;
export const TEST_NOTIFICATION_ID = 200_004;
export const REPLY_NOTIFICATION_ID = 200_005;

export type NotificationChannelId = 'cs-quests' | 'cs-checkin' | 'cs-timers';

export interface NativeNotifyPrefs {
  checkInEnabled: boolean;
  questsEnabled: boolean;
  windDownEnabled: boolean;
  restTimerEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  /** Off: a locked phone shows that something came, never what it says. */
  showWhenLocked: boolean;
}

export const DEFAULT_NATIVE_NOTIFY_PREFS: NativeNotifyPrefs = {
  checkInEnabled: true,
  questsEnabled: true,
  windDownEnabled: true,
  restTimerEnabled: true,
  // A common overnight range. Earlier than any saved default before it, so nothing starts arriving later.
  quietStart: '22:00',
  quietEnd: '08:00',
  showWhenLocked: false,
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
    showWhenLocked: raw?.showWhenLocked ?? DEFAULT_NATIVE_NOTIFY_PREFS.showWhenLocked,
  };
}

export type NotificationRoute =
  | { kind: 'quest'; questId: string }
  | { kind: 'quests'; questIds: string[] }
  | { kind: 'checkin' }
  | { kind: 'activity-menu'; windowId?: string }
  | { kind: 'workout' }
  /** A message from the sheet was tapped, so it was wanted. */
  | { kind: 'sheet-message' }
  /** Just the chat, from anywhere else. */
  | { kind: 'chat' };

export interface PlannedNotification {
  id: number;
  channelId: NotificationChannelId;
  title: string;
  body: string;
  atMs: number;
  route: NotificationRoute;
  /** Never shown on a locked phone, whatever the setting. */
  sensitive?: boolean;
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

/** Two weeks, so reminders keep coming if the app is not opened for a while. */
export const REMINDER_DAYS = 14;
const MAX_PLANNED_QUESTS = 60;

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
    const namesHidden = mentionsSensitive(sheet);
    const due = sheet.quests
      .filter((quest) => !quest.parentId && remindsFor(quest) && (quest.dueTime || quest.dueTimeByWeekday))
      .flatMap((quest) => openDates(quest, todayIso, REMINDER_DAYS).map((dateIso) => ({ quest, dateIso, atMs: localDateTimeMs(dateIso, dueTimeForDate(quest, dateIso) ?? '') ?? 0 })))
      .filter((item) => item.atMs > nowMs)
      .sort((a, b) => a.atMs - b.atMs)
      .slice(0, MAX_PLANNED_QUESTS);
    const seenIds = new Set<number>();
    for (const { quest, dateIso, atMs } of due) {
      const together = due.filter((item) => item.atMs === atMs);
      if (together[0].quest !== quest) continue;
      let id = questNotificationId(quest.id, dateIso);
      while (seenIds.has(id)) {
        id = QUEST_NOTIFICATION_ID_BASE + ((id - QUEST_NOTIFICATION_ID_BASE + 1) % QUEST_NOTIFICATION_ID_SPAN);
      }
      seenIds.add(id);
      out.push({
        id,
        channelId: 'cs-quests',
        ...(together.length > 1
          ? { title: `${together.length} quests to do now`, body: together.map((item) => item.quest.title).join(', '), route: { kind: 'quests', questIds: together.map((item) => item.quest.id) } }
          : { title: quest.title, body: quest.nextStep || 'Quest reminder from Character Sheet', route: { kind: 'quest', questId: quest.id } }),
        atMs,
        ...(together.some(({ quest: q }) => q.sensitive || namesHidden(`${q.title}\n${q.nextStep ?? ''}`)) ? { sensitive: true } : {}),
      });
    }
  }

  const cadenceMs = (sheet.headerConfig.checkInCadenceHours ?? 4) * 3_600_000;
  if (prefs.checkInEnabled && cadenceMs > 0) {
    // Someone who has never checked in is asked too, and one missed reminder does not end them.
    const lastMs = Date.parse(sheet.lastCheckInAt ?? '') || nowMs;
    const steps = Math.max(1, Math.floor((nowMs - lastMs) / cadenceMs) + 1);
    out.push({
      id: CHECKIN_NOTIFICATION_ID,
      channelId: 'cs-checkin',
      title: 'Check-in due',
      body: 'Take 30 seconds to log your measures and energy.',
      atMs: shiftOutOfQuietHours(lastMs + steps * cadenceMs, prefs.quietStart, prefs.quietEnd),
      route: { kind: 'checkin' },
    });
  }

  if (prefs.windDownEnabled && !options.windDownDismissedToday) {
    const windDown = ownWindDown(sheet.activityMenus);
    if (windDown) {
      const activityTitles = new Set(windDown.activities.map((a) => a.title));
      const loggedToday = sheet.story.journal.some(
        (j) => j.date === todayIso && j.activity && activityTitles.has(j.activity.title),
      );
      if (!loggedToday) {
        const atMs = localDateTimeMs(todayIso, windDown.startTime);
        if (atMs !== null && atMs > nowMs) {
          out.push({
            id: WINDDOWN_NOTIFICATION_ID,
            channelId: 'cs-checkin',
            title: windDown.title,
            body: windDown.subtitle || 'Time to wind down.',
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

  const windDown = ownWindDown(sheet.activityMenus);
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
    if (payload && payload.kind === 'quests' && Array.isArray(payload.questIds)) {
      return payload.questIds.every((id) => {
        const quest = questsById.get(String(id));
        return !quest || !remindsFor(quest) || isQuestDone(quest, todayIso);
      });
    }
    if (payload && payload.kind === 'quest' && typeof payload.questId === 'string') {
      const quest = questsById.get(payload.questId);
      return !quest || !remindsFor(quest) || isQuestDone(quest, todayIso);
    }
    return staleTodayQuestIds.has(n.id);
  });
}
