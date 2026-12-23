import { expect, test } from './fixtures';

type Sent = { id: number };
const CHECK_IN = 200_001;

/** On a stand-in for the Android app, whose notifications are kept in `phone`. */
test.describe('phone reminders', () => {
  test.use({ phoneContext: true });

  test('phone keeps check-in reminders that are turned back on, and is never left without any part way', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone page');
    await page.addInitScript(() => {
      const w = window as unknown as { phone: { sent: Sent[]; fewest: number }; Capacitor: { nativePromise: (p: string, m: string, o: { notifications?: Sent[] }) => Promise<unknown> } };
      const phone = (w.phone = { sent: [] as Sent[], fewest: 99 });
      const real = w.Capacitor.nativePromise;
      w.Capacitor.nativePromise = async (plugin, method, opts) => {
        if (plugin !== 'LocalNotifications') return real(plugin, method, opts);
        if (method.endsWith('Permissions')) return { display: 'granted' };
        const ids = (opts?.notifications ?? []).map((n) => n.id);
        if (method === 'schedule' || method === 'cancel') phone.sent = phone.sent.filter((n) => !ids.includes(n.id));
        if (method === 'schedule') phone.sent.push(...opts.notifications!.map((n) => ({ id: n.id })));
        phone.fewest = Math.min(phone.fewest, phone.sent.length);
        return method === 'getPending' || method === 'getDeliveredNotifications' ? { notifications: method === 'getPending' ? phone.sent : [] } : {};
      };
    });
    const phone = () => page.evaluate(() => (window as unknown as { phone: { sent: Sent[]; fewest: number } }).phone);
    const hasCheckIn = async () => (await phone()).sent.some((n) => n.id === CHECK_IN);

    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings and Sheet Data' });
    await settings.getByRole('button', { name: /^Messages/ }).click();
    const reminder = settings.getByLabel('Check-in reminder');
    await reminder.selectOption('8');
    await expect.poll(hasCheckIn).toBe(true);
    await page.waitForTimeout(700);
    await reminder.selectOption('off');
    await expect.poll(hasCheckIn).toBe(false);
    await reminder.selectOption('6');
    await expect.poll(hasCheckIn).toBe(true);
    await page.waitForTimeout(700);
    expect(await hasCheckIn()).toBe(true);

    // Android can stop the app at any moment, so there is never a point where everything has been taken off.
    await page.evaluate(() => { (window as unknown as { phone: { fewest: number } }).phone.fewest = 99; });
    await reminder.selectOption('4');
    await page.waitForTimeout(700);
    expect((await phone()).fewest).toBeGreaterThan(0);
  });
});
