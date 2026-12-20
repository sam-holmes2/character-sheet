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
      await page.getByRole('button', { name: /^Check-in Not checked in today/ }).click();
      await page.getByRole('button', { name: /Save Check-in/ }).click();
      const rail = page.locator('.cs-notice-rail');
      await expect(rail).toContainText('Check-in saved');
      const undo = page.locator('.cs-floating-undo');
      await expect(undo).toBeVisible();
      expect(overlaps((await rail.boundingBox())!, (await undo.boundingBox())!)).toBe(false);
    });
  }
});
