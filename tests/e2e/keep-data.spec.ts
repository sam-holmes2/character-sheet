import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { openSection, startBlank } from './sections';

test.use({ welcomeSeen: false });

/** A browser whose answer we choose, counting how often it is asked. */
async function browserThat(page: Page, answer: boolean) {
  await page.addInitScript((yes) => {
    const w = window as unknown as { asked: number };
    let kept = false;
    w.asked = 0;
    Object.defineProperty(navigator, 'storage', {
      value: { persisted: async () => kept, persist: async () => { w.asked += 1; kept = yes; return kept; }, estimate: async () => ({}) },
    });
  }, answer);
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number }).asked);
const settings = (page: Page) =>
  page.locator('.cs-dock-btn:has(img[src*="uiSettings"]):visible, .csm-settings:visible').first().click();

async function addWeapon(page: Page, isMobile: boolean) {
  await openSection(page, 'Inventory', isMobile);
  await page.getByRole('button', { name: '+ Add Weapon' }).click();
  await page.getByRole('button', { name: 'Custom item' }).click();
  await page.getByRole('combobox', { name: 'Name' }).fill('Courage');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Courage"');
}

test('keep data: asks once something of your own is in, not before, and says the browser agreed', async ({ page, isMobile }) => {
  await browserThat(page, true);
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
  expect(await asked(page)).toBe(0);
  await addWeapon(page, isMobile);
  await expect.poll(() => asked(page)).toBe(1);
  for (let i = 0; i < 3 && (await page.getByRole('dialog').count()); i += 1) await page.keyboard.press('Escape');
  await settings(page);
  await expect(page.locator('[data-keep-data="kept"]')).toContainText('has agreed');
});

test('keep data: a browser that says no is shown as no, and can be asked again', async ({ page }) => {
  await browserThat(page, false);
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await settings(page);
  const row = page.locator('[data-keep-data="not-kept"]');
  await expect(row).toContainText('may clear your sheet');
  await row.getByRole('button').click();
  await expect(row).toContainText('said no');
  expect(await asked(page)).toBe(1);
});

test('keep data: changing the Steve example never asks', async ({ page, isMobile }) => {
  await browserThat(page, true);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'See Steve’s example' }).click();
  await addWeapon(page, isMobile);
  expect(await asked(page)).toBe(0);
});
