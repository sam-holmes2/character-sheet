import { expect, savedSheetJson, test } from './fixtures';

/** The app left open overnight. A pretend clock, set just before midnight, is moved on past it. */
const late = () => {
  const d = new Date();
  d.setHours(23, 58, 0, 0);
  return d;
};
const iso = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');

test('midnight passes with the app open: today moves on, and help and the words being written stay', async ({ page, isMobile }) => {
  const before = late();
  const tomorrow = new Date(before);
  tomorrow.setDate(before.getDate() + 1);
  await page.clock.install({ time: before });
  await page.goto('/');
  const open = page.locator(isMobile ? '.csf-checkin' : '.cs-hud-header button[aria-label^="Check-in"]');
  await open.click();
  const form = page.locator(isMobile ? '.csm-checkin-page' : '.cs-modal-checkin');
  const note = form.getByLabel('Check-in note');
  await note.fill('i want to die');
  const samaritans = form.locator('.cs-chat-help').getByRole('link', { name: /116 123/ }).first();
  await expect(samaritans).toBeVisible();

  await page.clock.runFor(4 * 60_000);
  // Today has moved on: the date picker now allows the new day.
  await form.locator('button[aria-expanded]').last().click();
  const date = form.getByLabel('Check-in date');
  await expect(date).toHaveAttribute('max', iso(tomorrow));
  await expect(samaritans).toBeVisible();
  await expect(note).toHaveValue('i want to die');
  // It is still about the evening they began it on.
  await expect(date).toHaveValue(iso(before));
  await form.getByRole('button', { name: /Save Check-in/ }).click();
  await expect.poll(async () => JSON.parse(await savedSheetJson(page)).checkInHistory.find((r: { date: string }) => r.date === iso(before))?.note).toContain('i want to die');

  // Opened again, it is about the new day.
  await open.click();
  await form.locator('button[aria-expanded]').last().click();
  await expect(date).toHaveValue(iso(tomorrow));
});
