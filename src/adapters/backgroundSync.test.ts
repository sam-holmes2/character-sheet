import { describe, expect, it, vi } from 'vitest';
import {
  CHECKIN_NOTIFICATION_ID,
  DEFAULT_NATIVE_NOTIFY_PREFS,
  questNotificationId,
  type PlannedNotification,
} from '../domain/notificationPlan';
import {
  syncBackgroundDriveState,
  syncBackgroundNotifyConfig,
  toBackgroundScheduledMeta,
  type BackgroundSyncPlugin,
} from './backgroundSync';

describe('backgroundSync adapter', () => {
  it('maps planned notifications into compact background metadata with local dateIso', () => {
    const atMs = new Date(2026, 11, 19, 18, 30, 0).getTime();
    const planned: PlannedNotification[] = [
      {
        id: questNotificationId('q-gym', '2026-12-19'),
        channelId: 'cs-quests',
        title: 'Gym',
        body: 'Warm up',
        atMs,
        route: { kind: 'quest', questId: 'q-gym' },
      },
      {
        id: CHECKIN_NOTIFICATION_ID,
        channelId: 'cs-checkin',
        title: 'Check-in due',
        body: 'Log sliders',
        atMs: atMs + 3_600_000,
        route: { kind: 'checkin' },
      },
    ];

    expect(toBackgroundScheduledMeta(planned)).toEqual([
      {
        id: questNotificationId('q-gym', '2026-12-19'),
        kind: 'quest',
        questId: 'q-gym',
        dateIso: '2026-12-19',
        atMs,
      },
      {
        id: CHECKIN_NOTIFICATION_ID,
        kind: 'checkin',
        atMs: atMs + 3_600_000,
      },
    ]);
  });

  it('forwards drive state and notification configuration to the native plugin and swallows bridge errors', async () => {
    const plugin: BackgroundSyncPlugin = {
      setDriveState: vi.fn(async () => undefined),
      configureNotifications: vi.fn(async () => {
        throw new Error('bridge closed');
      }),
    };

    await syncBackgroundDriveState({ enabled: true, root: 'Character Sheet' }, plugin);
    expect(plugin.setDriveState).toHaveBeenCalledWith({ enabled: true, root: 'Character Sheet' });

    await expect(
      syncBackgroundNotifyConfig(
        {
          prefs: DEFAULT_NATIVE_NOTIFY_PREFS,
          windDownDismissedDate: '2026-12-19',
          planned: [],
        },
        plugin,
      ),
    ).resolves.toBeUndefined();
  });
});
