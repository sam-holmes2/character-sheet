import { Capacitor } from '@capacitor/core';
import {
  LocalNotifications,
  type Channel,
  type LocalNotificationSchema,
  type PermissionStatus,
} from '@capacitor/local-notifications';
import { getWindowOccurrenceKey } from '../domain/activityMenu';
import {
  REST_TIMER_NOTIFICATION_ID,
  TEST_NOTIFICATION_ID,
  findStaleDeliveredNotifications,
  isReconciledNotificationId,
  planNotifications,
  questNotificationId,
  type NativeNotifyPrefs,
  type NotificationRoute,
} from '../domain/notificationPlan';
import type { SheetV2 } from '../domain/types';
import { isNativeApp } from '../platform';
import { syncBackgroundNotifyConfig } from './backgroundSync';

export type NativeNotifyPermission = PermissionStatus['display'] | 'unsupported';

const CHANNELS: readonly Channel[] = [
  {
    id: 'cs-quests',
    name: 'Quest Reminders',
    description: 'Timed quest reminders from Character Sheet',
    importance: 4,
    visibility: 1,
    vibration: true,
  },
  {
    id: 'cs-checkin',
    name: 'Check-in Reminders',
    description: 'Check-in due and evening wind-down reminders',
    importance: 3,
    visibility: 1,
    vibration: true,
  },
  {
    id: 'cs-timers',
    name: 'Workout & Rest Timers',
    description: 'Workout rest countdown alerts',
    importance: 4,
    visibility: 1,
    vibration: true,
  },
];

let channelsPromise: Promise<void> | null = null;
let reconcileChain: Promise<void> = Promise.resolve();

async function ensureChannels(): Promise<void> {
  if (!isNativeNotifyAvailable()) return;
  if (!channelsPromise) {
    channelsPromise = Promise.all(CHANNELS.map((channel) => LocalNotifications.createChannel(channel)))
      .then(() => undefined)
      .catch(() => {
        channelsPromise = null;
      });
  }
  await channelsPromise;
}

export async function getNativeNotifyPermission(): Promise<NativeNotifyPermission> {
  if (!isNativeNotifyAvailable()) return 'unsupported';
  try {
    const status = await LocalNotifications.checkPermissions();
    return status.display;
  } catch {
    return 'unsupported';
  }
}

export async function requestNativeNotifyPermission(): Promise<NativeNotifyPermission> {
  if (!isNativeNotifyAvailable()) return 'unsupported';
  try {
    const current = await LocalNotifications.checkPermissions();
    if (current.display === 'granted') return 'granted';
    const next = await LocalNotifications.requestPermissions();
    return next.display;
  } catch {
    return 'unsupported';
  }
}

export async function sendNativeTestNotification(): Promise<{
  ok: boolean;
  message: string;
  permission: NativeNotifyPermission;
}> {
  if (!isNativeNotifyAvailable()) {
    return { ok: false, message: 'Native Android notifications are only available in the Android app.', permission: 'unsupported' };
  }
  const permission = await requestNativeNotifyPermission();
  if (permission !== 'granted') {
    return { ok: false, message: 'Allow notifications in Android settings to receive reminders.', permission };
  }
  await ensureChannels();
  const notification: LocalNotificationSchema = {
    id: TEST_NOTIFICATION_ID,
    channelId: 'cs-quests',
    title: 'Character Sheet',
    body: 'Android notifications are active.',
    schedule: { at: new Date(Date.now() + 750), allowWhileIdle: true },
    autoCancel: true,
    extra: { kind: 'checkin' } satisfies NotificationRoute,
  };
  await LocalNotifications.schedule({ notifications: [notification] });
  return { ok: true, message: 'Test notification scheduled.', permission };
}

function localDateIso(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isWindDownDismissedToday(sheet: SheetV2, now: Date): boolean {
  const windDown = sheet.activityMenus.find((m) => m.id === 'night-winddown' && m.enabled);
  if (!windDown || typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem(`cs-v2-activity-dismissed-${getWindowOccurrenceKey(windDown, now)}`));
  } catch {
    return false;
  }
}

export function reconcileNativeNotifications(
  sheet: SheetV2,
  prefs: NativeNotifyPrefs,
  now: Date = new Date(),
): Promise<void> {
  if (!isNativeNotifyAvailable()) return Promise.resolve();
  reconcileChain = reconcileChain
    .then(async () => {
      const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
      const toCancel = pending.notifications
        .filter((n) => isReconciledNotificationId(n.id))
        .map((n) => ({ id: n.id }));
      if (toCancel.length > 0) {
        await LocalNotifications.cancel({ notifications: toCancel });
      }
      const windDownDismissedToday = isWindDownDismissedToday(sheet, now);
      const windDownDismissedDate = windDownDismissedToday ? localDateIso(now) : '';
      const delivered = await LocalNotifications.getDeliveredNotifications().catch(() => ({ notifications: [] }));
      const staleDelivered = findStaleDeliveredNotifications(delivered.notifications, sheet, prefs, now, {
        windDownDismissedToday,
      });
      if (staleDelivered.length > 0) {
        await LocalNotifications.removeDeliveredNotifications({ notifications: staleDelivered }).catch(() => undefined);
      }
      const perm = await getNativeNotifyPermission();
      if (perm !== 'granted') {
        await syncBackgroundNotifyConfig({ prefs, windDownDismissedDate, planned: [] });
        return;
      }

      await ensureChannels();
      const planned = planNotifications(sheet, prefs, now, { windDownDismissedToday });
      if (planned.length > 0) {
        const notifications: LocalNotificationSchema[] = planned.map((item) => ({
          id: item.id,
          channelId: item.channelId,
          title: item.title,
          body: item.body,
          schedule: { at: new Date(item.atMs), allowWhileIdle: true },
          autoCancel: true,
          extra: item.route,
        }));
        await LocalNotifications.schedule({ notifications });
      }
      await syncBackgroundNotifyConfig({ prefs, windDownDismissedDate, planned });
    })
    .catch(() => undefined);
  return reconcileChain;
}

export async function cancelRestTimerNotification(): Promise<void> {
  if (!isNativeNotifyAvailable()) return;
  await LocalNotifications.cancel({ notifications: [{ id: REST_TIMER_NOTIFICATION_ID }] }).catch(() => undefined);
}

export async function scheduleRestTimerNotification(endsAtMs: number, enabled: boolean): Promise<void> {
  if (!isNativeNotifyAvailable()) return;
  await cancelRestTimerNotification();
  if (!enabled || endsAtMs <= Date.now()) return;
  const perm = await getNativeNotifyPermission();
  if (perm !== 'granted') return;
  await ensureChannels();
  await LocalNotifications.schedule({
    notifications: [
      {
        id: REST_TIMER_NOTIFICATION_ID,
        channelId: 'cs-timers',
        title: 'Rest timer done',
        body: 'Ready for your next set.',
        schedule: { at: new Date(endsAtMs), allowWhileIdle: true },
        autoCancel: true,
        extra: { kind: 'workout' } satisfies NotificationRoute,
      },
    ],
  }).catch(() => undefined);
}

function parseNotificationRoute(extra: unknown): NotificationRoute | null {
  if (!extra || typeof extra !== 'object') return null;
  const raw = extra as Record<string, unknown>;
  if (raw.kind === 'quest' && typeof raw.questId === 'string' && raw.questId) {
    return { kind: 'quest', questId: raw.questId };
  }
  if (raw.kind === 'checkin') return { kind: 'checkin' };
  if (raw.kind === 'workout') return { kind: 'workout' };
  if (raw.kind === 'activity-menu') {
    return {
      kind: 'activity-menu',
      ...(typeof raw.windowId === 'string' ? { windowId: raw.windowId } : {}),
    };
  }
  return null;
}

function isNativeNotifyAvailable(): boolean {
  return isNativeApp() && Capacitor.isPluginAvailable('LocalNotifications');
}

export async function clearDeliveredNotificationsForQuest(questId: string, todayIso: string): Promise<void> {
  if (!isNativeNotifyAvailable()) return;
  try {
    const delivered = await LocalNotifications.getDeliveredNotifications();
    const expectedTodayId = questNotificationId(questId, todayIso);
    const matches = delivered.notifications.filter((n) => {
      const route = parseNotificationRoute(n.data ?? n.extra);
      return (route?.kind === 'quest' && route.questId === questId) || n.id === expectedTodayId;
    });
    if (matches.length > 0) {
      await LocalNotifications.removeDeliveredNotifications({ notifications: matches });
    }
  } catch {
    // Ignore plugin failures when clearing already-tapped notifications.
  }
}

export function listenNotificationTaps(onNavigate: (route: NotificationRoute) => void): () => void {
  if (!isNativeNotifyAvailable()) return () => undefined;
  let disposed = false;
  try {
    const pendingHandle = LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      const route = parseNotificationRoute(action.notification?.extra);
      if (route) onNavigate(route);
    });
    void pendingHandle.catch(() => undefined);
    return () => {
      disposed = true;
      void pendingHandle.then((h) => (disposed ? h.remove() : undefined)).catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}
