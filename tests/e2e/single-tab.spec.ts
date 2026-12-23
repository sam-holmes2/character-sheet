import { expect, test } from './fixtures';

test('a second tab waits, can explicitly take over and releases on close', async ({ page, context }) => {
  const editor = '.cs-hud-header, .csm-header, .csf-page';
  const move = { name: 'Move editing here' };
  await page.goto('/');
  await expect(page.locator(editor).first()).toBeVisible();
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByRole('button', move)).toBeVisible();
  await expect(second.locator(editor)).toHaveCount(0);
  await expect(page.locator(editor).first()).toBeVisible();
  await second.getByRole('button', move).click();
  await expect(page.getByRole('button', move)).toBeVisible();
  await expect(page.locator(editor)).toHaveCount(0);
  await expect(second.locator(editor).first()).toBeVisible();
  await second.close();
  await expect(page.locator(editor).first()).toBeVisible();
});
