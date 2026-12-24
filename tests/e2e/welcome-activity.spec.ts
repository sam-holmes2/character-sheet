import { test, expect, savedSheetJson } from './fixtures';
import { giveOwnEvening, showHeader, tourLength } from './sections';

test.use({ welcomeSeen: false });

test('welcome-activity: overnight Welcome owns Escape, Activity stays available and returns on reload', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 22, 3) });
  await giveOwnEvening(page);
  await page.goto('/?demo=steve');
  const welcome = page.getByRole('dialog', { name: 'Welcome to Character Sheet' });
  const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
  const dismissed = () => page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('cs-v2-activity-dismissed-')));
  await expect(welcome).toBeVisible();
  await page.clock.fastForward(31000);
  await expect(activity).toHaveCount(0);
  await expect(welcome.getByRole('button', { name: 'Begin Quickstart' })).toBeFocused();
  const before = await savedSheetJson(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.clock.fastForward(61000);
  await expect(activity).toHaveCount(0);
  expect(await dismissed()).toBe(false);
  expect(await savedSheetJson(page)).toEqual(before);
  await page.reload();
  await expect(activity).toBeVisible();
  await expect(welcome).toHaveCount(0);
  await activity.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(activity).toHaveCount(0);
  expect(await dismissed()).toBe(true);
  await showHeader(page, Boolean(test.info().project.use.isMobile));
  await page.locator('.cs-ring-icon:not(.is-checkin):visible, .csm-icon-btn[aria-label^="Current mode"]:visible, .csm-icon-btn[aria-label="What now?"]:visible').click();
  await expect(activity.getByRole('region', { name: 'Recommended now' })).toBeVisible();
});

test('welcome-activity: an automatic window starting during the tour leaves the tour and new sheet usable', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 22, 22, 29) });
  await giveOwnEvening(page);
  await page.goto('/?demo=steve');
  await page.getByRole('button', { name: 'Take a tour' }).click();
  await page.clock.fastForward(120000);
  const card = page.getByRole('dialog');
  await expect(card).toHaveCount(1);
  const steps = await tourLength(page);
  for (let step = 1; step <= steps; step++) {
    await expect(card).toContainText(`Step ${step} of ${steps}`);
    await card.getByRole('button', { name: step < steps ? 'Next' : 'Finish' }).click();
  }
  await card.getByRole('button', { name: 'Quick picks' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
  await expect(card).toHaveCount(0);
});
