import { expect, savedSheetJson, test } from './fixtures';
import { tourLength } from './sections';

test.use({ welcomeSeen: false });

test.describe('First visit', () => {
  test('welcome tours the sheet once and Quick picks sticks', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    const dialog = page.getByRole('dialog', { name: 'Welcome to Character Sheet' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('without an AI key');

    await dialog.getByRole('button', { name: 'Take a tour' }).click();
    const steps = await tourLength(page);
    for (let step = 1; step <= steps; step++) {
      const card = page.getByRole('dialog');
      await expect(card).toContainText(`Step ${step} of ${steps}`);
      const box = (await card.boundingBox())!;
      const vp = page.viewportSize()!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
      await card.getByRole('button', { name: step < steps ? 'Next' : 'Finish' }).click();
    }

    await page.getByRole('dialog', { name: 'What I keep, and where' }).getByRole('button', { name: 'Quick picks' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Start your sheet' })).toBeVisible();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('region', { name: 'Start your sheet' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('See Steve’s example closes the welcome for good', async ({ page }) => {
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'See Steve’s example' }).click();
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
