import type { Page } from '@playwright/test';
import { expect, test, savedSheetJson } from './fixtures';

const rename = (page: Page, name: string) => page.evaluate((to) => new Promise<void>((ok, no) => {
  const open = indexedDB.open('character_sheet_v2', 1);
  open.onsuccess = () => {
    const tx = open.result.transaction('kv', 'readwrite');
    const kv = tx.objectStore('kv');
    const read = kv.get('sheet');
    read.onsuccess = () => kv.put({ ...read.result, name: to }, 'sheet');
    tx.oncomplete = () => { open.result.close(); ok(); };
    tx.onabort = () => no(tx.error);
  };
}), name);
const savedName = async (page: Page) => (JSON.parse((await savedSheetJson(page)) || 'null') as { name?: string } | null)?.name;

/** A slow start once showed an empty sheet, and a change made on it was saved over the real one. */
test('a slow start shows no sheet to change until the saved one is in', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => savedName(page)).toBeTruthy();
  await rename(page, 'Mira');
  // The app's own read of the sheet waits until it is let go.
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    const w = window as unknown as { letGo?: () => void };
    const held = new Promise<void>((ok) => { w.letGo = ok; });
    IDBObjectStore.prototype.get = function (key) {
      const req = get.call(this, key);
      if (key !== 'sheet') return req;
      return Object.defineProperty(req, 'onsuccess', { set: (done: () => void) => req.addEventListener('success', () => void held.then(done)) });
    };
  });
  await page.reload();
  await expect(page.getByText('Opening your sheet…')).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  // Storage that hangs still leaves a way out.
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await expect(page.getByText('Mira').first()).toBeVisible();
  expect(await savedName(page)).toBe('Mira');
});

/** The sheet was read again when the date changed, which could put back one from before the latest change. */
test('a new day does not read the sheet again', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-23T23:58:00') });
  await page.goto('/');
  await expect.poll(() => savedName(page)).toBeTruthy();
  const before = await savedName(page);
  await expect(page.getByText(before!).first()).toBeVisible();
  await rename(page, 'Someone else');
  await page.clock.fastForward('05:00');
  await page.waitForTimeout(1000);
  await expect(page.getByText('Someone else')).toHaveCount(0);
});

/** Anyone called Steve was taken for the example, and a blank sheet was saved over theirs. */
test('a real Steve keeps their sheet after reopening the app', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cs-own-sheet', '1'));
  await page.goto('/');
  await expect.poll(() => savedName(page)).toBe('Adventurer');
  await rename(page, 'Steve');
  await page.reload();
  await expect(page.getByText('Steve', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Steve', { exact: true }).first()).toBeVisible();
  expect(await savedName(page)).toBe('Steve');
});
