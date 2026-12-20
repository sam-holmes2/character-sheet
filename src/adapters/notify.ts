import { toPushSchedule } from '../domain/egress';
import { normalizeNativeNotifyPrefs, type NativeNotifyPrefs } from '../domain/notificationPlan';
import { remindsFor } from '../domain/questSchedule';
import type { Quest, SheetV2 } from '../domain/types';
import { isNativeApp } from '../platform';
import { reconcileNativeNotifications } from './nativeNotify';
import { IndexedDbStorageAdapter } from './storage';

export const OPEN_CHECKIN_TAB_EVENT = 'cs-open-checkin-tab';

export interface MobileNotifySettings {
  pushRelayUrl?: string;
  vapidPublicKey?: string;
  nativeNotify?: Partial<NativeNotifyPrefs>;
}

const settingsStorage = new IndexedDbStorageAdapter();

export async function loadNativeNotifyPrefs(): Promise<NativeNotifyPrefs> {
  try {
    const settings = await settingsStorage.loadSettings<MobileNotifySettings>();
    return normalizeNativeNotifyPrefs(settings?.nativeNotify);
  } catch {
    return normalizeNativeNotifyPrefs(null);
  }
}

export async function reconcileAppNotifications(sheet: SheetV2, now: Date = new Date()): Promise<void> {
  if (!isNativeApp()) return;
  const prefs = await loadNativeNotifyPrefs();
  await reconcileNativeNotifications(sheet, prefs, now);
}

const activeTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  return Notification.requestPermission();
}

export async function showReminderNotification(
  title: string,
  body: string,
  tag = 'cs-quest-reminder',
): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return false;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          tag,
          icon: '/assets/painted/logo.webp',
        });
        return true;
      }
    } catch {
      // Fall back to direct Notification constructor below.
    }
  }

  new Notification(title, { body, tag });
  return true;
}

export async function sendTestNotification(): Promise<{ ok: boolean; message: string }> {
  const perm = await requestNotificationPermission();
  if (perm === 'unsupported') {
    return { ok: false, message: 'Notifications are not supported in this browser.' };
  }
  if (perm !== 'granted') {
    return { ok: false, message: 'Notification permission was denied in browser settings.' };
  }
  const shown = await showReminderNotification(
    'Character Sheet',
    'Mobile & desktop quest reminders are active.',
    'cs-test-notification',
  );
  return shown
    ? { ok: true, message: 'Test notification sent.' }
    : { ok: false, message: 'Could not display notification.' };
}

export function cancelQuestReminder(questId: string): void {
  const existing = activeTimers.get(questId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(questId);
  }
}

export function scheduleQuestReminder(quest: Quest, now: Date = new Date()): boolean {
  cancelQuestReminder(quest.id);
  if (!remindsFor(quest) || !quest.dueTime || typeof window === 'undefined') {
    return false;
  }

  const match = /^(\d{2}):(\d{2})$/.exec(quest.dueTime);
  if (!match) return false;

  const target = new Date(now);
  target.setHours(Number(match[1]), Number(match[2]), 0, 0);
  const delayMs = target.getTime() - now.getTime();
  if (delayMs <= 0) return false;

  const timer = setTimeout(() => {
    activeTimers.delete(quest.id);
    void showReminderNotification(
      quest.title,
      quest.nextStep || 'Quest reminder from Character Sheet',
      `cs-quest-${quest.id}`,
    );
  }, delayMs);

  activeTimers.set(quest.id, timer);
  return true;
}

export function syncAllQuestReminders(quests: readonly Quest[], now: Date = new Date()): number {
  let scheduled = 0;
  const activeIds = new Set(quests.map((q) => q.id));
  for (const existingId of activeTimers.keys()) {
    if (!activeIds.has(existingId)) cancelQuestReminder(existingId);
  }
  for (const quest of quests) {
    if (scheduleQuestReminder(quest, now)) scheduled += 1;
  }
  return scheduled;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

export async function subscribeWebPush(
  vapidPublicKey: string,
  relayUrl: string,
  quests: readonly Quest[],
): Promise<{ ok: boolean; message: string }> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, message: 'Web Push requires an installed PWA / HTTPS service worker.' };
  }
  const perm = await requestNotificationPermission();
  if (perm !== 'granted') {
    return { ok: false, message: 'Allow notifications first to enable mobile push reminders.' };
  }
  if (!vapidPublicKey.trim() || !relayUrl.trim()) {
    return { ok: false, message: 'Enter both your VAPID public key and personal push relay URL.' };
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey.trim()),
  });

  const schedules = quests
    .filter((q) => remindsFor(q) && q.dueTime)
    .map(toPushSchedule);

  const res = await fetch(relayUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), schedules }),
  });
  if (!res.ok) {
    return { ok: false, message: `Push relay returned status ${res.status}.` };
  }
  return { ok: true, message: `Subscribed mobile push for ${schedules.length} timed quest(s).` };
}
