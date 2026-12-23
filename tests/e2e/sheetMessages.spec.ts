import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';

type Sent = { id: number; channelId: string; body: string; schedule: { at: string }; extra: { kind: string } };
interface FakePhone { sent: Sent[]; cancelled: number[]; allowed: boolean; tap?: (e: unknown) => void }

/** CS-164: the sheet messaging first, on a stand-in for the Android app. */
test.describe('messages from the sheet', () => {
  test.use({ phoneContext: true, welcomeSeen: false });

  test('phone sheet asks once, sets a reminder, writes ahead and opens the chat from a notification', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    await page.addInitScript(() => {
      const w = window as unknown as { phone: FakePhone; Capacitor: { nativePromise: (p: string, m: string, o: never) => Promise<unknown>; nativeCallback: unknown } };
      const phone: FakePhone = (w.phone = { sent: [], cancelled: [], allowed: localStorage.getItem('test-allowed') === '1' });
      const real = w.Capacitor.nativePromise;
      w.Capacitor.nativePromise = async (plugin, method, opts: { notifications?: Sent[] } & never) => {
        if (plugin !== 'LocalNotifications') return real(plugin, method, opts);
        if (method === 'requestPermissions') {
          phone.allowed = true;
          localStorage.setItem('test-allowed', '1');
        }
        if (method.endsWith('Permissions')) return { display: phone.allowed ? 'granted' : 'prompt' };
        if (method === 'schedule') phone.sent.push(...JSON.parse(JSON.stringify(opts.notifications)));
        if (method === 'cancel') {
          const ids = opts.notifications!.map((n) => n.id);
          phone.cancelled.push(...ids);
          phone.sent = phone.sent.filter((n) => !ids.includes(n.id));
        }
        if (method === 'getPending') return { notifications: phone.sent };
        if (method === 'getDeliveredNotifications') return { notifications: [] };
        return {};
      };
      w.Capacitor.nativeCallback = (plugin: string, _m: string, o: { eventName?: string }, cb: (e: unknown) => void) => {
        if (plugin === 'LocalNotifications' && o.eventName === 'localNotificationActionPerformed') {
          phone.tap = cb;
          // Android hands over the tap that started the app as soon as someone listens.
          const first = localStorage.getItem('test-tap');
          localStorage.removeItem('test-tap');
          if (first) cb({ notification: { extra: { kind: first } } });
        }
        return 'cb';
      };
    });
    await page.route('https://generativelanguage.googleapis.com/**', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] } });
      const body = JSON.stringify(route.request().postDataJSON());
      const ahead = body.includes('write your next messages now');
      const answer = ahead
        ? { messages: [{ when: 1, about: 'main', text: 'Which bit of the big plan feels lightest today?' }] }
        : { reply: 'Set. I’ll nudge you at 8.', options: [], remember: [], style: '', interviewDone: false, changes: body.includes('remind me at 8') ? [{ kind: 'reminder', title: 'Stretch', time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }, { kind: 'main_quest', title: 'Swim in the sea' }] : [{ kind: 'main_quest', title: 'Swim in the sea' }] };
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } });
    });
    const sheetMessages = () => page.evaluate(() => (window as unknown as { phone: FakePhone }).phone.sent.filter((n) => n.extra.kind === 'sheet-message'));

    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    await page.getByRole('button', { name: 'Let my sheet interview me' }).click();
    const chat = page.getByRole('dialog', { name: 'Chat' });
    await chat.getByLabel('Paste your key').fill('made-up-key');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();
    await expect(chat.getByRole('region', { name: 'Messages from me' })).toHaveCount(0);
    await chat.getByRole('button', { name: 'Coach', exact: true }).click();

    const ask = chat.getByRole('region', { name: 'Messages from me' });
    await expect(ask).toContainText('two or three times a day between 10:00 and 20:00');
    await expectHealthyLayout(page);
    await chat.getByRole('button', { name: 'Tap to change' }).click();
    await expect(ask.getByLabel(/^Check-ins/)).not.toBeChecked();
    await ask.getByRole('button', { name: 'Sounds good' }).click();
    await expect(ask).toHaveCount(0);

    await chat.getByLabel('Chat message').fill('remind me at 8 to stretch');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"dueTime":"08:00"');
    await expect(chat).toContainText('Remind you: Stretch, 08:00, every day');
    await expect.poll(async () => (await sheetMessages()).map((n) => n.body)).toEqual(['Which bit of the big plan feels lightest today?']);
    const all = await page.evaluate(() => (window as unknown as { phone: FakePhone }).phone.sent);
    expect(all.filter((n) => n.extra.kind === 'quest').length).toBeGreaterThan(10);
    expect(all.some((n) => 'showWhenLocked' in n.extra)).toBe(false);

    await chat.getByRole('button', { name: 'Settings' }).click();
    const list = chat.getByRole('region', { name: 'Messages and reminders' });
    await expect(list).toContainText('Stretch');
    await expect(list.getByLabel(/^Message for/)).toHaveValue(/big plan/);
    await expectHealthyLayout(page);
    await list.getByRole('button', { name: 'Pause' }).first().click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { phone: FakePhone }).phone.sent.filter((n) => n.extra.kind === 'quest').length)).toBe(0);

    // Two days on, the notification has shown. Tapping it opens the chat with those words waiting.
    await page.clock.setFixedTime(new Date(Date.now() + 2 * 86_400_000));
    await chat.getByRole('button', { name: 'Close chat' }).click();
    await page.evaluate(() => (window as unknown as { phone: FakePhone }).phone.tap?.({ notification: { extra: { kind: 'sheet-message' } } }));
    await expect(chat.locator('.cs-journal-msg.is-ai').last()).toContainText('big plan feels lightest');

    // A check-in notification that starts the app opens the sliders straight away.
    await page.evaluate(() => localStorage.setItem('test-tap', 'checkin'));
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('slider').first()).toBeVisible();
  });
});
