import type { Page } from '@playwright/test';
import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';

const quests = async (page: Page) => (JSON.parse(await savedSheetJson(page)) as { quests: { title: string; dueTime?: string; recurrence?: { freq: string } }[] }).quests;

test.describe('quest-said', () => {
  test.describe('someone new', () => {
    test.use({ welcomeSeen: false });

    test('quest-said: a first Quest typed with its time is set up that way', async ({ page, isMobile }) => {
      await page.goto('/', { waitUntil: 'load' });
      await page.getByRole('button', { name: 'Quick picks' }).click();
      const start = page.getByRole('region', { name: 'Start your sheet' });
      if (isMobile) await start.getByRole('button', { name: 'Skip' }).click();
      await start.getByLabel(/That’s a Quest/).fill('eat lunch every day at 1pm');
      await expect(start.getByRole('status')).toContainText('Eat lunch');
      await expect(start.getByRole('status')).toContainText('every day');
      await expectHealthyLayout(page);
      if (isMobile) {
        await start.getByRole('button', { name: 'Next' }).click();
        await start.getByRole('button', { name: 'Skip' }).click();
      }
      await start.getByRole('button', { name: 'Open my sheet' }).click();
      await expect.poll(() => quests(page)).toMatchObject([{ title: 'Eat lunch', dueTime: '13:00', recurrence: { freq: 'daily' } }]);
    });
  });

  test('quest-said: adding a Quest reads its day and time, and one tap keeps the words as typed', async ({ page, isMobile }) => {
    await page.goto('/', { waitUntil: 'load' });
    const add = async (words: string, keep: boolean) => {
      if (isMobile) {
        await page.locator('.csm-bar [data-tab="quests"]').click();
        await page.getByRole('button', { name: /^(\+|Add( a)? quest)/i }).first().click();
      } else await page.getByRole('button', { name: '+ Add quest' }).click();
      const box = page.getByLabel(isMobile ? 'Quest name' : 'New quest title');
      await box.fill(words);
      if (keep) await page.getByRole('button', { name: 'Keep my words as typed' }).click();
      await expectHealthyLayout(page);
      await page.getByRole('button', { name: isMobile ? 'Add quest' : 'Add', exact: true }).last().click();
      await expect(box).toHaveCount(0);
    };
    await add('call mum sunday 6pm', false);
    await add('watch Friday Night Lights', true);
    const mine = async () => (await quests(page)).filter((q) => /call mum|night lights/i.test(q.title)).map((q) => [q.title, q.dueTime, 'dueDate' in q]);
    await expect.poll(mine).toEqual([['Call mum', '18:00', true], ['watch Friday Night Lights', undefined, false]]);
    if (isMobile) return;
    // Regular, chosen by hand, wins over words that name one day.
    await page.getByRole('button', { name: '+ Add quest' }).click();
    await page.getByLabel('New quest title').fill('water ferns sunday');
    await expect(page.getByText(/I’ll add/)).toBeVisible();
    await page.getByLabel('Quest kind').selectOption('regular');
    await expect(page.getByText(/I’ll add/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await quests(page)).find((q) => /ferns/.test(q.title))).toMatchObject({ title: 'water ferns sunday', kind: 'regular' });
  });
});
