import { expect, savedSheetJson, test } from './fixtures';

test.use({ welcomeSeen: false });

test.describe('First visit', () => {
  test('welcome tours the sheet once and Start my own sheet sticks', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    const dialog = page.getByRole('dialog', { name: 'Welcome to Character Sheet' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Steve is fictional');

    await dialog.getByRole('button', { name: 'Show me around' }).click();
    for (let step = 1; step <= 5; step++) {
      const card = page.getByRole('dialog');
      await expect(card).toContainText(`Step ${step} of 5`);
      const box = (await card.boundingBox())!;
      const vp = page.viewportSize()!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
      await card.getByRole('button', { name: step < 5 ? 'Next' : 'Finish' }).click();
    }

    await page.getByRole('dialog', { name: 'Make it yours' }).getByRole('button', { name: 'Start my own sheet' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Adventurer', { exact: false }).first()).toBeVisible();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByText('Adventurer', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Explore Steve closes the welcome for good', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: "Explore Steve's sheet" }).click();
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
