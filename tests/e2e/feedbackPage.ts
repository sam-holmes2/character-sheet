import { expect, savedSheetJson } from './fixtures';

type Page = import('@playwright/test').Page;

/** The example sheet under another name, at noon, on its third day of use. */
export async function open(page: Page, { clarity = 70, mark = {}, time = '12:00:00' }: { clarity?: number; mark?: object; time?: string } = {}, base = '/') {
  await page.clock.install({ time: new Date(`2026-06-20T${time}`) });
  await page.goto(base);
  await expect.poll(() => savedSheetJson(page)).toContain('"name"');
  const sheet = JSON.parse(await savedSheetJson(page));
  sheet.name = 'Moss';
  sheet.quests = [{ ...sheet.quests[0], id: 'q-bike', title: 'Repair the bike', recurrence: undefined, doneToday: false, steps: undefined, workout: undefined, dueDate: '2026-06-20' }];
  sheet.checkInHistory = [{ date: '2026-06-20', measures: Object.fromEntries(Object.keys(sheet.checkIn).map((k) => [k, clarity])) }];
  await page.evaluate(async ({ next, feedback }) => {
    localStorage.setItem('cs-own-sheet', '1');
    localStorage.setItem('backup-mark', JSON.stringify({ sinceMs: Date.now(), saved: true, held: { sheet: 0, rest: 0 } }));
    localStorage.setItem('feedback-mark', JSON.stringify(feedback));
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
  }, { next: sheet, feedback: { days: ['2026-06-18', '2026-06-19'], asks: 0, ...mark } });
  await page.reload();
  await expect(page.getByText('Repair the bike').first()).toBeVisible();
}

/** On a phone, Quests are ticked on their own screen and the card waits on the sheet. */
export const tick = async (page: Page) => {
  const tab = page.getByRole('navigation', { name: 'Main' });
  const phone = await tab.isVisible();
  if (phone) await tab.getByRole('button', { name: 'Quests' }).click();
  await page.locator('[aria-label^="Tick Repair"]:visible, [aria-label^="Complete Repair"]:visible').first().click();
  if (phone) await tab.getByRole('button', { name: 'Sheet' }).click();
};
export const card = (page: Page) => page.getByRole('region', { name: 'Feedback' });
