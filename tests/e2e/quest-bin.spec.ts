import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet, showHeader } from './sections';

/**
 * CS-66: moving a Quest to the bin takes it off every list and shows it in the Character Sheet
 * overview's Quest bin, where Restore puts it back exactly. The bin survives a reload.
 * Fictional copy of Steve at 390x844 (touch) and 1440x900 (mouse).
 */
test.use({ actionTimeout: 8_000 });

type Q = { id: string; title: string };
type Saved = { quests: Q[]; questBin?: { id: string; quest: Q }[] };
const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}

async function importFixture(page: Page) {
  page.on('dialog', (d) => d.accept());
  await page.goto('/', { waitUntil: 'load' });
  await importSheet(page, { ...steve, name: 'Robin' }, page.viewportSize()!.width <= 600);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await page.goto('/', { waitUntil: 'load' });
}

async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

async function overview(page: Page) {
  await showHeader(page, page.viewportSize()!.width <= 600);
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeAll(page: Page) {
  for (let i = 0; i < 6 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function binQuest(page: Page, title: string, touch: boolean) {
  const sheet = await overview(page);
  await press(sheet.getByRole('button', { name: /^Main Quest/ }), touch);
  const quests = page.getByRole('dialog', { name: /^Quests/ });
  await expect(quests).toBeVisible();
  await press(quests.locator('.cs-quest-title-btn', { hasText: title }).first(), touch);
  const drawer = page.getByRole('dialog', { name: 'quest details' });
  await expect(drawer).toBeVisible();
  await press(drawer.getByRole('button', { name: 'Move to bin' }), touch);
  await expect(drawer).toHaveCount(0);
  await expect(quests.locator('.cs-quest-title-btn', { hasText: title })).toHaveCount(0);
  await closeAll(page);
}

test.describe('Quest bin (CS-66)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('quest-bin: a Quest moved to the bin shows in the Character Sheet with Restore, and survives reload', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const touch = testInfo.project.name === 'mobile-chromium';
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date().setHours(13, 0, 0, 0));
    await importFixture(page);

    // A bin that is empty is not shown.
    let sheet = await overview(page);
    await expect(sheet.getByRole('region', { name: 'Quest bin' })).toHaveCount(0);
    await closeAll(page);

    const first = (await saved(page)).quests.find((q) => q.title === 'Plan a Weekend Visit')!;
    expect(first).toBeTruthy();
    await binQuest(page, first.title, touch);
    await expect.poll(async () => (await saved(page)).quests.some((q) => q.id === first.id)).toBe(false);
    expect((await saved(page)).questBin?.map((b) => b.quest)).toEqual([first]);

    // The bin lists it with Restore, which puts it back exactly and empties the bin.
    sheet = await overview(page);
    const bin = sheet.getByRole('region', { name: 'Quest bin' });
    await expect(bin).toContainText(first.title);
    await bin.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`quest-bin-${touch ? 390 : 1440}.png`) });
    const restore = bin.getByRole('button', { name: `Restore ${first.title}` });
    const box = (await restore.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await press(restore, touch);
    await expect.poll(async () => (await saved(page)).quests.find((q) => q.id === first.id)).toEqual(first);
    expect((await saved(page)).questBin).toEqual([]);
    await expect(bin).toHaveCount(0);
    await closeAll(page);

    // Binned again, it is still in the bin after a reload, and restores from there.
    await binQuest(page, first.title, touch);
    await expect.poll(async () => (await saved(page)).questBin?.length).toBe(1);
    await page.reload({ waitUntil: 'load' });
    sheet = await overview(page);
    await press(sheet.getByRole('region', { name: 'Quest bin' }).getByRole('button', { name: `Restore ${first.title}` }), touch);
    await expect.poll(async () => (await saved(page)).quests.find((q) => q.id === first.id)).toEqual(first);
  });
});
