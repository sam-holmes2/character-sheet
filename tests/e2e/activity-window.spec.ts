import { test, expect, savedSheetJson } from './fixtures';
import { giveOwnEvening, showHeader } from './sections';

test('activity-window shows scheduled choices first and removes them at expiry', async ({ page, isMobile }) => {
  await page.clock.install({ time: await page.evaluate(() => new Date(2026, 11, 22, 22, 29).getTime()) });
  await giveOwnEvening(page);
  await page.goto('/?demo=steve');
  await showHeader(page, isMobile);
  const launch = page.locator('.cs-ring-icon:not(.is-checkin):visible, .csm-icon-btn[aria-label^="Current mode"]:visible, .csm-icon-btn[aria-label="What now?"]:visible');
  const dialog = page.getByRole('dialog', { name: 'Activity', exact: true });
  const group = dialog.getByRole('region', { name: 'Recommended now' });
  const choices = group.getByRole('button');
  await launch.click();
  await expect(dialog).toBeVisible();
  await expect(group).toHaveCount(0);
  await page.clock.fastForward(120000);
  await expect(choices).toHaveCount(5);
  const day = dialog.locator('.cs-activity-day');
  expect((await group.boundingBox())!.y).toBeLessThan((await day.boundingBox())!.y);
  const labels = await dialog.locator('.cs-mode-tile-name').allTextContents();
  expect(new Set(labels).size).toBe(10);
  expect(labels).toHaveLength(10);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();
  await launch.click();
  const logged = async () => JSON.parse(await savedSheetJson(page)).story.journal
    .filter((entry: { activity?: { title: string } }) => entry.activity?.title === 'Reading').length;
  const before = await logged();
  await choices.filter({ hasText: 'Reading' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(logged).toBe(before + 1);
  await launch.click();
  await expect(choices).toHaveCount(5);
  await page.clock.fastForward(330 * 60000);
  await expect(group).toHaveCount(0);
  await expect(day).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
});
