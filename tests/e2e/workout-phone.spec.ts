import { expect, test } from './fixtures';

test('workout-phone: hours into a workout, its name, clock and closing buttons all read clearly', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.locator('.csm-bar:visible, .cs-hud-header:visible').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('cs:open-workout')));
  await page.getByRole('button', { name: /^Build me a workout/ }).click();
  await page.getByLabel('Resistance bands').check();
  await page.getByRole('button', { name: 'Build my workout' }).click();
  await page.getByRole('button', { name: 'Save and start' }).click();

  const session = page.getByRole('dialog', { name: 'Workout', exact: true });
  const name = session.getByRole('heading', { name: 'Band workout' });
  await expect(name).toBeVisible();
  // One line, so no word is broken in two.
  expect(await name.evaluate((h) => h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).fontSize))).toBeLessThan(2.2);

  const started = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(new Date(started + 2 * 3_600_000 + 5 * 60_000));
  await expect(session.getByLabel('Session time')).toHaveText('2h 5m');

  await session.getByRole('button', { name: 'Finish', exact: true }).click();
  const words = (await page.getByRole('dialog', { name: 'Finish workout' }).getByRole('textbox', { name: 'Brain dump' }).boundingBox())!;
  const back = (await page.getByRole('button', { name: 'Back to workout' }).boundingBox())!;
  expect(back.y).toBeGreaterThanOrEqual(words.y + words.height);
});
