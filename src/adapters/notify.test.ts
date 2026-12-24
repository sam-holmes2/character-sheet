import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPEN_WORKOUT_EVENT } from '../domain/workout';
import type { Quest } from '../domain/types';
import { openWorkoutList, scheduleQuestReminder, subscribeWebPush, takeWorkoutRequest } from './notify';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps a tap that asks for the workouts until their screen exists, then hands it over once', () => {
  const window = new EventTarget();
  vi.stubGlobal('window', window);
  openWorkoutList();
  expect(takeWorkoutRequest()).toBe(true);
  expect(takeWorkoutRequest()).toBe(false);
  // With the screen already there, it hears the tap at once.
  const heard: boolean[] = [];
  window.addEventListener(OPEN_WORKOUT_EVENT, () => heard.push(takeWorkoutRequest()));
  openWorkoutList();
  expect(heard).toEqual([true]);
  expect(takeWorkoutRequest()).toBe(false);
});

it('a browser reminder leaves out the words of something sensitive while it is hidden', () => {
  vi.useFakeTimers();
  try {
    const shown: string[] = [];
    class FakeNotification { static permission = 'granted'; constructor(title: string, o: { body: string }) { shown.push(`${title} | ${o.body}`); } }
    vi.stubGlobal('window', { Notification: FakeNotification });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('Notification', FakeNotification);
    const quest = { id: 'q', title: 'Moonlit errand', nextStep: 'Buy a lantern', kind: 'side', dueDate: '2026-12-24', dueTime: '09:00', notifyReminder: true, sensitive: true, completedDates: [] } as unknown as Quest;
    const now = new Date(2026, 11, 24, 8, 59);
    for (const hiding of [true, false]) {
      scheduleQuestReminder(quest, () => hiding, now);
      vi.advanceTimersByTime(61_000);
    }
    expect(shown).toEqual(['Quest reminder | Open Character Sheet to see which one.', 'Moonlit errand | Buy a lantern']);
  } finally {
    vi.useRealTimers();
  }
});

describe('turning on reminders through a relay', () => {
  const browser = (ready: Promise<unknown>) => {
    const Notification = { permission: 'granted', requestPermission: async () => 'granted' };
    vi.stubGlobal('Notification', Notification);
    vi.stubGlobal('window', { Notification, PushManager: class {} });
    vi.stubGlobal('navigator', { serviceWorker: { ready } });
  };
  const ready = Promise.resolve({ pushManager: { subscribe: async () => ({ toJSON: () => ({}) }) } });
  const ask = () => subscribeWebPush('AAAA', 'https://relay.example/', []);

  it('says so when the relay cannot be reached', async () => {
    browser(ready);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await ask()).toEqual({ ok: false, message: expect.stringMatching(/could not reach your relay/) });
  });

  it('stops waiting when the browser never gets ready', async () => {
    vi.useFakeTimers();
    browser(new Promise(() => {}));
    const asked = ask();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await asked).toEqual({ ok: false, message: expect.stringMatching(/taking too long/) });
  });

  it('still turns them on when all is well', async () => {
    browser(ready);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
    expect((await ask()).ok).toBe(true);
  });
});
