import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

test.use({ welcomeSeen: false });

async function firstQuest(page: Page, isMobile: boolean, words: string, title: string) {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  if (isMobile) await start.getByRole('button', { name: 'Skip' }).click();
  await start.getByLabel(/That’s a Quest/).fill(words);
  if (isMobile) {
    await start.getByRole('button', { name: 'Next' }).click();
    await start.getByRole('button', { name: 'Skip' }).click();
  }
  await start.getByRole('button', { name: 'Open my sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain(title);
}

/** Closes the app, moves the clock, opens it again and finds the Quest's row. */
async function rowAt(page: Page, isMobile: boolean, when: Date, title: string) {
  await page.clock.setSystemTime(when);
  await page.reload({ waitUntil: 'load' });
  if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
  return page.locator(isMobile ? '.csm-quest' : '.cs-quest-row').filter({ hasText: title }).first();
}

test('overdue-day: after a week away, a Quest whose day has gone says its day, not a time still to come', async ({ page, isMobile }) => {
  await firstQuest(page, isMobile, 'pay school trip tomorrow 5pm', 'Pay school trip');
  const back = new Date();
  back.setHours(8, 30, 0, 0);
  const due = new Date(back.getTime() + 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const row = await rowAt(page, isMobile, new Date(back.getTime() + 8 * 86_400_000), 'Pay school trip');
  await expect(row).toContainText(isMobile ? `from ${due}` : due);
  await expect(row).not.toContainText(/in \d+h/);
});

test('overdue-day: a pill just after midnight counts down the evening before', async ({ page, isMobile }) => {
  await firstQuest(page, isMobile, 'take pill tomorrow 00:30', 'Take pill');
  const evening = new Date();
  evening.setHours(23, 10, 0, 0);
  const row = await rowAt(page, isMobile, evening, 'Take pill');
  await expect(row).toContainText(/in 1h (19|20)m/);
  if (isMobile) return;
  // Marked "Didn't do" the evening before, it stops counting as something left to do. Marked again, it counts.
  const left = page.locator('.cs-quest-col-head').first().locator('span');
  const mark = async () => {
    await row.getByRole('button', { name: 'Tick Take pill' }).click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: "Didn't do" }).click();
  };
  await expect(left).toHaveText('1');
  await mark();
  await expect(left).toHaveText('0');
  await mark();
  await expect(left).toHaveText('1');
  // One day on from its own day, not from this evening.
  await row.getByRole('button', { name: '+1d' }).click();
  await expect(page.locator('.cs-quest-row').filter({ hasText: 'Take pill' })).toHaveCount(0);
});
