import { describe, expect, it } from 'vitest';
import { createDemoSheet } from './demoSheet';
import {
  CHECKIN_NOTIFICATION_ID,
  DEFAULT_NATIVE_NOTIFY_PREFS,
  REST_TIMER_NOTIFICATION_ID,
  WINDDOWN_NOTIFICATION_ID,
  findStaleDeliveredNotifications,
  isManagedNotificationId,
  isReconciledNotificationId,
  planNotifications,
  questNotificationId,
  shiftOutOfQuietHours,
} from './notificationPlan';

describe('notificationPlan', () => {
  it('plans timed incomplete quests and omits them once completed for that date', () => {
    const now = new Date(2026, 11, 19, 10, 0, 0);
    const sheet = createDemoSheet('2026-12-19');
    sheet.lastCheckInAt = new Date(2026, 11, 19, 9, 0, 0).toISOString();
    sheet.quests = [
      {
        id: 'q-timed',
        kind: 'side',
        title: 'Call dentist',
        priority: 2,
        progress: 0,
        xpReward: 15,
        dueDate: '2026-12-19',
        dueTime: '14:30',
        notifyReminder: true,
        nextStep: 'Book cleaning',
        completedDates: [],
      },
      {
        id: 'q-muted',
        kind: 'side',
        title: 'Silent task',
        priority: 2,
        progress: 0,
        xpReward: 10,
        dueDate: '2026-12-19',
        dueTime: '15:00',
        notifyReminder: false,
        completedDates: [],
      },
    ];

    const planned = planNotifications(sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now);
    const questItem = planned.find((p) => p.route.kind === 'quest');
    expect(questItem?.title).toBe('Call dentist');
    expect(questItem?.body).toBe('Book cleaning');
    expect(questItem?.id).toBe(questNotificationId('q-timed', '2026-12-19'));
    expect(planned.some((p) => p.title === 'Silent task')).toBe(false);

    // Completing the quest (e.g. from desktop sync) cancels its phone reminder.
    const completedSheet = {
      ...sheet,
      quests: sheet.quests.map((q) => (q.id === 'q-timed' ? { ...q, completedDates: ['2026-12-19'] } : q)),
    };
    const afterDone = planNotifications(completedSheet, DEFAULT_NATIVE_NOTIFY_PREFS, now);
    expect(afterDone.some((p) => p.route.kind === 'quest')).toBe(false);
  });

  it('reminds for a timed Quest with no reminder setting (default on), but not an untimed one', () => {
    const now = new Date(2026, 11, 19, 10, 0, 0);
    const sheet = createDemoSheet('2026-12-19');
    const base = { kind: 'side' as const, priority: 2 as const, progress: 0, xpReward: 10, dueDate: '2026-12-19', completedDates: [] };
    sheet.quests = [
      { ...base, id: 'q-default', title: 'Timed, never set', dueTime: '16:00' },
      { ...base, id: 'q-untimed', title: 'No time' },
    ];
    const titles = planNotifications(sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now).filter((p) => p.route.kind === 'quest').map((p) => p.title);
    expect(titles).toEqual(['Timed, never set']);
  });

  it('shifts overnight check-in reminders out of quiet hours (22:30 - 08:00) to 08:00', () => {
    const lateNight = new Date(2026, 11, 19, 23, 15, 0).getTime();
    const shiftedFromLate = new Date(shiftOutOfQuietHours(lateNight, '22:30', '08:00'));
    expect(shiftedFromLate.getDate()).toBe(20);
    expect(shiftedFromLate.getHours()).toBe(8);
    expect(shiftedFromLate.getMinutes()).toBe(0);

    const earlyMorning = new Date(2026, 11, 20, 6, 30, 0).getTime();
    const shiftedFromEarly = new Date(shiftOutOfQuietHours(earlyMorning, '22:30', '08:00'));
    expect(shiftedFromEarly.getDate()).toBe(20);
    expect(shiftedFromEarly.getHours()).toBe(8);
    expect(shiftedFromEarly.getMinutes()).toBe(0);

    const now = new Date(2026, 11, 19, 20, 0, 0);
    const sheet = createDemoSheet('2026-12-19');
    sheet.headerConfig.checkInCadenceHours = 4;
    sheet.lastCheckInAt = new Date(2026, 11, 19, 19, 0, 0).toISOString(); // due at 23:00 -> shifts to 08:00 next morning
    const planned = planNotifications(sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now);
    const checkIn = planned.find((p) => p.id === CHECKIN_NOTIFICATION_ID);
    expect(checkIn).toBeDefined();
    expect(new Date(checkIn!.atMs).getHours()).toBe(8);
    expect(new Date(checkIn!.atMs).getDate()).toBe(20);
  });

  it('schedules night wind-down unless logged or dismissed today, and uses separate ID bands', () => {
    const now = new Date(2026, 11, 19, 18, 0, 0);
    const sheet = createDemoSheet('2026-12-19');
    const planned = planNotifications(sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now);
    const windDown = planned.find((p) => p.id === WINDDOWN_NOTIFICATION_ID);
    expect(windDown).toBeDefined();
    expect(windDown?.route).toEqual({ kind: 'activity-menu', windowId: 'night-winddown' });

    const dismissed = planNotifications(sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now, { windDownDismissedToday: true });
    expect(dismissed.some((p) => p.id === WINDDOWN_NOTIFICATION_ID)).toBe(false);

    expect(isReconciledNotificationId(questNotificationId('q1', '2026-12-19'))).toBe(true);
    expect(isReconciledNotificationId(CHECKIN_NOTIFICATION_ID)).toBe(true);
    expect(isReconciledNotificationId(WINDDOWN_NOTIFICATION_ID)).toBe(true);
    expect(isReconciledNotificationId(200_003)).toBe(false); // rest timer stays outside reconciled cancellation
    expect(isManagedNotificationId(200_003)).toBe(true);
    expect(isManagedNotificationId(999)).toBe(false);
  });

  it('flags stale delivered quest, check-in, and wind-down notifications while keeping active/rest ones', () => {
    const now = new Date(2026, 11, 19, 15, 0, 0);
    const sheet = createDemoSheet('2026-12-19');
    sheet.lastCheckInAt = new Date(2026, 11, 19, 14, 0, 0).toISOString();
    sheet.headerConfig.checkInCadenceHours = 4;
    sheet.quests = [
      {
        id: 'q-done',
        kind: 'side',
        title: 'Gym',
        priority: 1,
        progress: 100,
        xpReward: 20,
        dueDate: '2026-12-19',
        dueTime: '12:00',
        notifyReminder: true,
        completedDates: ['2026-12-19'],
      },
      {
        id: 'q-open',
        kind: 'side',
        title: 'Stretch',
        priority: 2,
        progress: 0,
        xpReward: 10,
        dueDate: '2026-12-19',
        dueTime: '14:00',
        notifyReminder: true,
        completedDates: [],
      },
    ];

    const delivered = [
      { id: questNotificationId('q-done', '2026-12-19'), data: { kind: 'quest', questId: 'q-done' } },
      { id: questNotificationId('q-open', '2026-12-19'), data: { kind: 'quest', questId: 'q-open' } },
      { id: questNotificationId('q-deleted', '2026-12-18'), data: { kind: 'quest', questId: 'q-deleted' } },
      { id: CHECKIN_NOTIFICATION_ID, data: { kind: 'checkin' } },
      { id: WINDDOWN_NOTIFICATION_ID, data: { kind: 'activity-menu', windowId: 'night-winddown' } },
      { id: REST_TIMER_NOTIFICATION_ID, data: { kind: 'workout' } },
    ];

    const stale = findStaleDeliveredNotifications(delivered, sheet, DEFAULT_NATIVE_NOTIFY_PREFS, now, {
      windDownDismissedToday: true,
    });
    expect(stale.map((n) => n.id)).toEqual([
      questNotificationId('q-done', '2026-12-19'),
      questNotificationId('q-deleted', '2026-12-18'),
      CHECKIN_NOTIFICATION_ID,
      WINDDOWN_NOTIFICATION_ID,
    ]);
  });
});
