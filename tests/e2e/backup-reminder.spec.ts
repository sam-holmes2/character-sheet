import { expect, test, savedSheetJson } from './fixtures';

const DAY = 86_400_000;

/** The reminder looks a few seconds in, and remembers what it found for the next time Home opens. */
const looked = (page: import('@playwright/test').Page) =>
  expect.poll(() => page.evaluate(() => localStorage.getItem('backup-look')), { timeout: 15_000 }).not.toBeNull();

/** The example sheet under another name, last backed up `days` ago when it held nothing, on a second visit. */
async function open(page: import('@playwright/test').Page, days: number, clarity: number, visits = 2) {
  await page.goto('/');
  await expect.poll(() => savedSheetJson(page)).toContain('"name"');
  const sheet = JSON.parse(await savedSheetJson(page));
  sheet.name = 'Moss';
  const today = new Date().toLocaleDateString('en-CA');
  sheet.checkInHistory = [{ date: today, measures: Object.fromEntries(Object.keys(sheet.checkIn).map((k) => [k, clarity])) }];
  await page.evaluate(async ({ next, mark }) => {
    localStorage.setItem('cs-own-sheet', '1');
    localStorage.setItem('backup-mark', JSON.stringify(mark));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('character_sheet_v2');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(next, 'sheet');
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, { next: sheet, mark: { sinceMs: Date.now() - days * DAY, saved: true, held: { sheet: 0, rest: 0 } } });
  await page.reload();
  if (visits < 2) return;
  await looked(page);
  await page.reload();
}

test.describe('Backup reminder', () => {
  test('never comes in on a page in use, only as Home opens or while it is out of sight', async ({ page }) => {
    await open(page, 22, 70, 1);
    const nudge = page.getByRole('region', { name: 'Backup reminder' });
    await page.waitForTimeout(5_000); // well past its first look
    await expect(nudge).toBeHidden();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(nudge).toBeVisible();
    await page.reload();
    await expect(nudge).toBeVisible();
  });

  test('saves a backup in one tap and then goes', async ({ page }) => {
    await open(page, 22, 70);
    const nudge = page.getByRole('region', { name: 'Backup reminder' });
    await expect(nudge).toContainText('3 weeks ago');
    const download = page.waitForEvent('download');
    await nudge.getByRole('button', { name: 'Save a backup' }).click();
    expect((await download).suggestedFilename()).toContain('character-sheet-backup-moss');
    await expect(nudge).toBeHidden();
  });

  test('Not now is remembered', async ({ page }) => {
    await open(page, 22, 70);
    const nudge = page.getByRole('region', { name: 'Backup reminder' });
    await nudge.getByRole('button', { name: 'Not now' }).click();
    await expect(nudge).toBeHidden();
    await page.reload();
    await page.waitForTimeout(4_000);
    await expect(nudge).toBeHidden();
  });

  test('stays away on a hard day', async ({ page }) => {
    await open(page, 22, 20);
    await page.waitForTimeout(4_000);
    await expect(page.getByRole('region', { name: 'Backup reminder' })).toBeHidden();
  });
});
