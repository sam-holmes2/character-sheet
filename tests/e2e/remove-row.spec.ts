import { expect, test, savedSheetJson } from './fixtures';

/** A skill or enemy added by mistake can be taken off from its own page, and Undo brings back all of it. */
test.describe('Remove a skill or enemy', () => {
  for (const [kind, key] of [['skill', 'skills'], ['enemy', 'enemies']] as const) {
    test(`${kind}: Remove, then Undo`, async ({ page, isMobile }) => {
      test.skip(!isMobile, 'The phone layout; the button is the same on a computer');
      await page.goto('/');
      await page.locator(`.csm-bar [data-tab=${key}]`).click();
      const rows = async () => JSON.parse(await savedSheetJson(page))[key];
      const cards = page.locator('.csm-card');
      const count = await cards.count();
      await cards.first().click();
      const drawer = page.getByRole('dialog', { name: `${kind} details` });
      // Saves the example once, so there is a stored copy to compare with.
      await drawer.getByLabel('Description').fill('Mine, in my words');
      await drawer.getByRole('button', { name: `Save ${kind} text` }).click();
      await expect.poll(async () => JSON.stringify(await rows())).toContain('Mine, in my words');
      const before = await rows();
      await drawer.getByRole('button', { name: `Remove ${kind}` }).click();
      await expect(drawer).toBeHidden();
      await expect(cards).toHaveCount(count - 1);
      await expect.poll(async () => JSON.stringify(await rows())).not.toContain('Mine, in my words');
      const toast = page.locator('.csm-toast');
      await expect(toast).toContainText('Removed "');
      await toast.getByRole('button', { name: 'Undo' }).click();
      await expect(cards).toHaveCount(count);
      await expect.poll(rows).toEqual(before);
    });
  }
});
