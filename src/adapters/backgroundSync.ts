import { Capacitor, registerPlugin } from '@capacitor/core';
import type { NativeNotifyPrefs, PlannedNotification } from '../domain/notificationPlan';
import { isNativeApp } from '../platform';

export interface BackgroundScheduledMeta {
  id: number;
  kind: PlannedNotification['route']['kind'];
  questId?: string;
  dateIso?: string;
  atMs: number;
}

export interface BackgroundSyncPlugin {
  setDriveState(options: { enabled: boolean; root?: string }): Promise<void>;
  configureNotifications(options: {
    prefs: NativeNotifyPrefs;
    windDownDismissedDate: string;
    scheduled: BackgroundScheduledMeta[];
  }): Promise<void>;
}

const defaultPlugin = (): BackgroundSyncPlugin => registerPlugin<BackgroundSyncPlugin>('BackgroundSync');

function localDateIsoFromMs(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toBackgroundScheduledMeta(planned: readonly PlannedNotification[]): BackgroundScheduledMeta[] {
  return planned.map((item) => ({
    id: item.id,
    kind: item.route.kind,
    ...(item.route.kind === 'quest' ? { questId: item.route.questId, dateIso: localDateIsoFromMs(item.atMs) } : {}),
    atMs: item.atMs,
  }));
}

function isAvailable(): boolean {
  return isNativeApp() && Capacitor.isPluginAvailable('BackgroundSync');
}

export async function syncBackgroundDriveState(
  options: { enabled: boolean; root?: string },
  plugin: BackgroundSyncPlugin | null = isAvailable() ? defaultPlugin() : null,
): Promise<void> {
  if (!plugin) return;
  try {
    await plugin.setDriveState(options);
  } catch {
    // Ignore native bridge failures when running outside Android or during teardown.
  }
}

export async function syncBackgroundNotifyConfig(
  options: {
    prefs: NativeNotifyPrefs;
    windDownDismissedDate: string;
    planned: readonly PlannedNotification[];
  },
  plugin: BackgroundSyncPlugin | null = isAvailable() ? defaultPlugin() : null,
): Promise<void> {
  if (!plugin) return;
  try {
    await plugin.configureNotifications({
      prefs: options.prefs,
      windDownDismissedDate: options.windDownDismissedDate,
      scheduled: toBackgroundScheduledMeta(options.planned),
    });
  } catch {
    // Ignore native bridge failures when running outside Android or during teardown.
  }
}
