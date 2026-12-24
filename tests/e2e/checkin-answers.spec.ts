import { expect, test, savedSheetJson } from './fixtures';

test('Check-in saves only what was answered, and says so when there is nothing to save', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.locator(isMobile ? '.csf-checkin' : '.cs-hud-header button[aria-label^="Check-in"]').click();
  const form = page.locator(isMobile ? '.csm-checkin-page' : '.cs-modal-checkin');
  const save = form.getByRole('button', { name: /Save Check-in/ });
  const saved = async () => JSON.parse(await savedSheetJson(page));
  await form.getByRole('button', { name: 'Date & reminder' }).click();
  // The sample sheet already has a reading today, so answer a day that has none.
  const day = '2026-01-05';
  await form.getByLabel('Check-in date').fill(day);
  const ofThatDay = async () => (await saved()).checkInHistory.find((r: { date: string }) => r.date === day)?.measures;
  const before = (await saved()).checkInHistory;

  await expect(form.getByRole('slider')).toHaveCount(4);
  await expect(form.getByText(/^Answer any you like/)).toBeVisible();
  for (const slider of await form.getByRole('slider').all()) await expect(slider).toHaveAttribute('aria-valuetext', 'Not set');
  await save.click();
  await expect(form.getByText('Nothing to save yet.')).toBeVisible();
  expect((await saved()).checkInHistory).toEqual(before);

  // One answered with a click, one kept where it was from the keyboard, two left alone.
  const energy = form.getByRole('slider', { name: /^Energy/ });
  const rail = form.locator('.cs-juicy-slider', { hasText: 'Energy' }).locator('.cs-juicy-rail');
  const box = (await rail.boundingBox())!;
  await rail.click({ position: { x: box.width * 0.8, y: box.height / 2 } });
  await expect(energy).not.toHaveAttribute('aria-valuetext', 'Not set');
  const clarity = form.getByRole('slider', { name: /^Clarity/ });
  const kept = Number(await clarity.inputValue());
  await clarity.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => Object.keys((await ofThatDay()) ?? {}).sort()).toEqual(['clarity', 'energy']);
  expect((await ofThatDay()).clarity).toBe(kept);
  await expect(form.getByRole('slider', { name: /^Connection/ })).toHaveAttribute('aria-valuetext', 'Not set');
  // The role is a word to tap, not a line under every slider.
  await form.getByRole('button', { name: 'Tank', exact: true }).click();
  await expect(page.getByText(/^TankHolds steady/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText(/^TankHolds steady/)).toHaveCount(0);
  await expect(form).toBeVisible();
  // On the phone the save bar runs to the screen's edges, past the form's own padding, so the page is what must not scroll.
  expect(await (isMobile ? page.locator('html') : form).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('checkin.png') });
  await save.click();
  await expect(form).toHaveCount(0);
  expect(Object.keys(await ofThatDay()).sort()).toEqual(['clarity', 'energy']);
});
