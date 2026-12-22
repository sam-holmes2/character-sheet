import { expect, test } from './fixtures';

/**
 * CS-400: phone Quick Add is a named modal that takes focus into its text field, keeps Tab and Shift+Tab
 * inside and hands focus back to + on Escape, backdrop and Add. Escape and backdrop never submit, a blank
 * draft cannot be added, and Add saves exactly one Inbox entry that Undo removes. Fictional text only.
 */
test.use({ actionTimeout: 8_000 });

type Page = import('@playwright/test').Page;

const isFocusedIn = (selector: string) => (page: Page) =>
  page.evaluate((s) => !!document.querySelector(s)?.contains(document.activeElement), selector);

/** Matching entries in the saved sheet's Inbox, read back from IndexedDB. */
const saved = (page: Page, text: string) =>
  page.evaluate(async (text) => {
    const sheet = await new Promise<{ inbox?: { text: string }[] } | null>((resolve) => {
      const req = indexedDB.open('character_sheet_v2');
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) { db.close(); return resolve(null); }
        const get = db.transaction('kv').objectStore('kv').get('sheet');
        get.onsuccess = () => { db.close(); resolve(get.result ?? null); };
      };
      req.onerror = () => resolve(null);
    });
    return sheet?.inbox?.filter((row) => row.text === text).length ?? 0;
  }, text);

for (const tab of ['sheet', 'quests'] as const) {
  test(`quick-add from ${tab} is a keyboard-contained modal that returns focus to +`, async ({ page }, testInfo) => {
    test.skip(!testInfo.project.use.hasTouch, 'phone viewports only');
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('.csm-bar')).toBeVisible();
    if (tab === 'quests') await page.locator('.csm-bar [data-tab="quests"]').tap();

    const launcher = page.locator('.csm-fab');
    const dialog = page.getByRole('dialog', { name: 'Add to Inbox' });
    const form = page.locator('.csm-quickadd');
    const field = form.getByRole('textbox', { name: 'Add to Inbox' });
    const add = form.getByRole('button', { name: 'Add', exact: true });
    const fieldFocused = isFocusedIn('.csm-quickadd textarea');
    const formFocused = isFocusedIn('.csm-quickadd');
    const launcherFocused = isFocusedIn('.csm-fab');
    const marker = `Fictional lighthouse keeper ${tab} ${testInfo.project.name}`;

    // Enter opens a named native modal with focus in the field.
    await launcher.focus();
    await launcher.press('Enter');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el instanceof HTMLDialogElement && el.matches(':modal')), 'native modal').toBe(true);
    await expect.poll(() => fieldFocused(page)).toBe(true);

    // Blank guard: whitespace keeps Add disabled and Enter does nothing.
    await expect(add).toBeDisabled();
    await field.fill('   ');
    await expect(add).toBeDisabled();
    await field.press('Enter');
    await expect(dialog).toBeVisible();

    // Tab from Add wraps to the field; Shift+Tab from the field wraps to Add.
    await field.fill(marker);
    await expect(add).toBeEnabled();
    await add.focus();
    await page.keyboard.press('Tab');
    expect(await formFocused(page), 'Tab stays inside').toBe(true);
    await expect.poll(() => fieldFocused(page)).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await formFocused(page), 'Shift+Tab stays inside').toBe(true);
    await expect(add).toBeFocused();

    // Escape closes without submitting and returns focus to +.
    await field.press('Escape');
    await expect(form).toHaveCount(0);
    await expect.poll(() => launcherFocused(page)).toBe(true);
    expect(await saved(page, marker)).toBe(0);
    await expect(page.getByText('Added to Inbox', { exact: true })).toHaveCount(0);

    // Touch opening also lands in the field; the backdrop closes without submitting and returns focus to +.
    await launcher.tap();
    await expect(dialog).toBeVisible();
    await expect.poll(() => fieldFocused(page)).toBe(true);
    await field.fill(marker);
    await page.touchscreen.tap(12, 24);
    await expect(form).toHaveCount(0);
    await expect.poll(() => launcherFocused(page)).toBe(true);
    expect(await saved(page, marker)).toBe(0);

    // Add saves exactly one entry, even when clicked twice in one task, and Undo removes it.
    await launcher.tap();
    await field.fill(marker);
    await add.evaluate((el: HTMLElement) => { el.click(); el.click(); });
    await expect(page.getByText('Added to Inbox', { exact: true })).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect.poll(() => launcherFocused(page)).toBe(true);
    await expect.poll(() => saved(page, marker), { timeout: 8_000 }).toBe(1);
    await page.locator('.csm-toast').getByRole('button', { name: 'Undo' }).tap();
    await expect.poll(() => saved(page, marker), { timeout: 8_000 }).toBe(0);
  });
}
