import { expect, test } from './fixtures';

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('Save feedback stays readable', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'desktop dock only');
  });

  for (const width of [1000, 1280]) {
    test(`check-in toast is not covered by Undo at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/', { waitUntil: 'load' });
      await page.locator('.cs-hud-header').getByRole('button', { name: /^Check-in/ }).click();
      await page.getByLabel('Check-in note').fill('A made-up day');
      await page.getByRole('button', { name: /Save Check-in/ }).click();
      const rail = page.locator('.cs-notice-rail');
      await expect(rail).toContainText('Check-in saved');
      const undo = page.locator('.cs-floating-undo');
      await expect(undo).toBeVisible();
      expect(overlaps((await rail.boundingBox())!, (await undo.boundingBox())!)).toBe(false);
    });
  }

  test('a message goes once there was time to read it, stays under the mouse, and Undo is still there', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    const rail = page.locator('.cs-notice-rail');
    await page.locator('.cs-hud-header').getByRole('button', { name: /^Check-in/ }).click();
    await page.getByLabel('Check-in note').fill('A made-up day');
    await page.getByRole('button', { name: /Save Check-in/ }).click();
    await expect(rail).toContainText('Check-in saved');
    await rail.hover();
    await page.clock.runFor(30_000);
    await expect(rail).toBeVisible();
    await page.mouse.move(700, 300);
    await page.clock.runFor(10_000);
    await expect(rail).toHaveCount(0);
    await expect(page.locator('.cs-floating-undo')).toBeVisible();
  });

  test('"Didn’t do" goes like any other message, and one about something not saved stays', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    const rail = page.locator('.cs-notice-rail');
    await page.getByRole('button', { name: /^Tick Strength workout/ }).click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: "Didn't do" }).click();
    await expect(rail).toContainText("didn't do");
    await page.mouse.move(700, 300);
    await page.clock.runFor(30_000);
    await expect(rail).toHaveCount(0);

    await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new Error('full'); }; });
    await page.getByRole('button', { name: /^Tick Strength workout/ }).click();
    await expect(rail).toContainText(/not saved/i);
    await page.mouse.move(700, 300);
    await page.clock.runFor(60_000);
    await expect(rail).toContainText(/not saved/i);
  });
});
