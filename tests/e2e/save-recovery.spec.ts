import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';

test('device loss keeps a private copy available without claiming a local save', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
  await page.goto('/');
  const warning = page.getByRole('button', { name: /^Not saved(?: on device|\. Tap to back up)$/ });
  await expect(warning).toBeVisible();
  await warning.click();
  await expect(page.locator('[data-storage-warning]')).toContainText('before closing');
  await expect(page.getByText(/^(Saved here only|Saved on phone|Saved locally)$/)).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await page.locator('[data-storage-warning]').getByRole('button', { name: 'Save a backup' }).click();
  const json = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(json.sheet.name).toBeTruthy();
  expect(json.sheet).toHaveProperty('rawLog');
  await page.locator('.cs-modal').getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(warning).toBeVisible();
});

test('local quota failure plus offline Drive never claims a local save', async ({ page }) => {
  await page.goto('/');
  await page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csm-settings:visible').first().click();
  await page.locator('.cs-modal').getByRole('button', { name: 'Advanced' }).click();
  await page.locator('.cs-modal').getByRole('button', { name: /^Your own servers/ }).click();
  await page.getByPlaceholder(/Google OAuth/).fill('verify.apps.googleusercontent.com');
  await page.locator('.cs-modal').getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Sign in and sync' }).click();
  const status = page.locator('.cs-modal [data-drive-status]');
  await expect(status).toHaveAttribute('data-drive-status', 'synced', { timeout: 20_000 });

  const original = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save a backup' }).click();
  const { sheet } = JSON.parse(await readFile(await (await original).path(), 'utf8'));
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (url, init) => String(url).includes('googleapis.com')
      ? Promise.reject(new TypeError('Offline fixture')) : fetch(url, init);
    IDBObjectStore.prototype.put = () => { throw new DOMException('Full fixture', 'QuotaExceededError'); };
  });
  page.on('dialog', dialog => dialog.accept());
  await page.locator('.cs-modal').getByRole('button', { name: 'Restore' }).click();
  await page.locator('.cs-modal input[type="file"]').setInputFiles({
    name: 'hero.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...sheet, name: 'Changed Hero' })),
  });
  const replace = page.getByRole('button', { name: 'Replace sheet', exact: true });
  const warning = page.getByRole('button', { name: /^Not saved(?: on device|\. Tap to back up)$/ });
  await expect(replace.or(warning).first()).toBeVisible();
  if (await replace.isVisible()) await replace.click();
  await warning.click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(status).toHaveText('Not synced');
  await expect(page.getByText(/^(Saved here only|Saved on phone|Saved locally)$/)).toHaveCount(0);
  const copy = page.waitForEvent('download');
  await page.locator('[data-storage-warning]').getByRole('button', { name: 'Save a backup' }).click();
  expect(JSON.parse(await readFile(await (await copy).path(), 'utf8')).sheet.name).toBe('Changed Hero');
});
