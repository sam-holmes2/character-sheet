import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { importSheet, showHeader } from './sections';

/**
 * CS-386: closing a changed existing Ally or gear editor by Escape or an outside tap saves once, with
 * one Undo (a real tap on the phone toast, a click on desktop). The phone editor fills the screen, so
 * its close is Android back (MobileShell's window Escape); desktop uses the Escape key and an outside click. Unchanged closes, both Score launchers,
 * explicit Cancel, new drafts and dismissing only a child picker save nothing. An invalid change stays
 * open. Dates, pins, scenes and an absent score survive; a stale Undo never reverts a later edit.
 * Fictional copy of Steve at 390x844 (touch) and 1440x900 (mouse and keyboard).
 */
test.use({ actionTimeout: 8_000 });

type Ally = { id: string; name: string; description: string; artKey: string; meaningfulDate?: string; pinnedToHeader?: boolean; claimedAt?: string; equippedScene?: boolean };
type Item = { id: string; name: string; description: string; alignment?: number; linkedIds?: string[]; priority: number };
type Saved = { allies: Ally[]; inventory: Item[] };

const steve = JSON.parse(readFileSync(join(process.cwd(), 'src', 'domain', 'demo', 'steve.json'), 'utf8')).sheet;
const fixture = {
  ...steve,
  name: 'Robin',
  // Maya is pinned so the close-save must keep the pin; Independence has no score yet.
  allies: steve.allies.map((a: Ally) => (a.id === 'steve-gratitude-maya' ? { ...a, pinnedToHeader: true } : a)),
  inventory: steve.inventory.map((i: Item) => {
    if (i.id !== 'loot-4') return i;
    const { alignment: _drop, ...rest } = i;
    return rest;
  }),
};

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}
const ally = async (page: Page, id: string) => (await saved(page)).allies.find((a) => a.id === id)!;
const item = async (page: Page, id: string) => (await saved(page)).inventory.find((i) => i.id === id)!;

async function importFixture(page: Page) {
  // Import asks to replace the sheet in a native confirm.
  page.on('dialog', (d) => d.accept());
  await page.goto('/', { waitUntil: 'load' });
  await importSheet(page, fixture, page.viewportSize()!.width <= 600);
  await expect.poll(() => savedSheetJson(page), { timeout: 10_000 }).toContain('"name":"Robin"');
  await page.goto('/', { waitUntil: 'load' });
}

async function openList(page: Page, title: 'Allies' | 'Inventory') {
  const overview = page.getByRole('dialog', { name: 'Character Sheet', exact: true });
  if (!(await overview.isVisible())) {
    await showHeader(page, page.viewportSize()!.width <= 600);
    await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  }
  await overview.getByRole('button', { name: title === 'Allies' ? /^Ally/ : /^Inventory/ }).click();
  const dialog = page.locator(`.cs-backdrop-fullscreen[role="dialog"][aria-label~="${title}"]`);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function press(control: Locator, touch: boolean) {
  await control.scrollIntoViewIfNeeded();
  if (touch) await control.tap();
  else await control.click();
}

/**
 * Desktop: a click on the editor's own backdrop. The phone editor fills the screen, so there is no
 * outside to tap; its close is Android back, which MobileShell turns into this same window Escape.
 */
async function outside(page: Page, editor: Locator, touch: boolean) {
  if (touch) return androidBack(page);
  const form = (await editor.locator('form').boundingBox())!;
  const vp = page.viewportSize()!;
  const y = form.y > 12 ? 6 : Math.min(vp.height - 6, form.y + form.height + 6);
  const x = vp.width / 2;
  expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('cs-backdrop'), [x, y])).toBe(true);
  await page.mouse.click(x, y);
}

/** What MobileShell's Android backButton listener dispatches when a dialog is open. */
async function androidBack(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
}

/** Desktop: the Escape key. Phone (no hardware keyboard): Android back. */
async function dismiss(page: Page, editor: Locator, touch: boolean) {
  if (touch) await androidBack(page);
  else await page.keyboard.press('Escape');
}

async function undoToast(page: Page, text: string, touch: boolean) {
  // The phone shell announces every change itself, so there is one message, not two.
  const toast = page.locator(touch ? '.csm-toast' : '.cs-close-save-toast');
  await expect(toast).toContainText(touch ? text.replace(/^Saved /, 'Updated "') : text);
  if (touch) await expect(page.locator('.cs-close-save-toast')).toHaveCount(0);
  await press(toast.getByRole('button', { name: 'Undo', exact: true }), touch);
  if (!touch) await expect(toast).toHaveCount(0);
}

test.describe('Editor dismissal (CS-386)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone project');
  });

  test('editor-dismissal: a changed existing Ally saves on close with one Undo; unchanged, Cancel, invalid and new drafts save nothing', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const touch = testInfo.project.name === 'mobile-chromium';
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date().setHours(13, 0, 0, 0));
    await importFixture(page);
    const MAYA = 'steve-gratitude-maya';
    const original = await ally(page, MAYA);
    const list = await openList(page, 'Allies');
    const editor = page.getByRole('dialog', { name: 'Edit Ally', exact: true });
    const card = list.locator('.cs-ally-card', { hasText: 'Maya' });
    const openMaya = async () => {
      await press(card.getByRole('button', { name: 'Edit', exact: true }), touch);
      await expect(editor).toBeVisible();
    };

    // Unchanged closes by Escape and by an outside tap or click save nothing.
    let before = await savedSheetJson(page);
    await openMaya();
    await dismiss(page, editor, touch);
    await expect(editor).toHaveCount(0);
    await expect(list, 'closing the editor leaves the list open').toBeVisible();
    await openMaya();
    await outside(page, editor, touch);
    await expect(editor).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'unchanged closes').toBe(before);
    await expect(page.locator('.cs-close-save-toast')).toHaveCount(0);

    // Cancel discards a changed draft.
    await openMaya();
    await editor.getByLabel('Description').fill('A fictional note to discard');
    await press(editor.getByRole('button', { name: 'Cancel', exact: true }).last(), touch);
    await expect(editor).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'Cancel').toBe(before);

    // Changed description and artwork: closing only the Artwork picker keeps the editor and saves nothing.
    await openMaya();
    await editor.getByLabel('Description').fill('Weekend walks by the fictional canal');
    await press(editor.getByRole('button', { name: 'Change picture', exact: true }), touch);
    const art = page.getByRole('dialog', { name: 'Artwork', exact: true });
    await expect(art).toBeVisible();
    await press(art.locator('button[aria-pressed="false"]').first(), touch);
    const chosenArt = await editor.locator('img.cs-portrait-frame').first().getAttribute('alt');
    if (touch) await press(art.getByRole('button', { name: 'Close', exact: true }), true);
    else await page.keyboard.press('Escape');
    await expect(art).toHaveCount(0);
    await expect(editor).toBeVisible();
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'child picker dismissal').toBe(before);

    // The editor's own close saves once, keeping date, pin and claim, and offers one Undo.
    await dismiss(page, editor, touch);
    await expect(editor).toHaveCount(0);
    await expect.poll(async () => (await ally(page, MAYA)).description).toBe('Weekend walks by the fictional canal');
    const changed = await ally(page, MAYA);
    expect(changed.artKey).not.toBe(original.artKey);
    expect(chosenArt).toBeTruthy();
    expect(changed.meaningfulDate).toBe(original.meaningfulDate);
    expect(changed.pinnedToHeader).toBe(true);
    expect(changed.claimedAt).toBe(original.claimedAt);
    await page.screenshot({ path: testInfo.outputPath(`editor-dismissal-ally-toast-${touch ? 390 : 1440}.png`) });
    await undoToast(page, 'Saved Maya', touch);
    await expect.poll(() => ally(page, MAYA)).toEqual(original);

    // Invalid: an emptied name stays open with a message; Cancel then discards it.
    before = await savedSheetJson(page);
    await openMaya();
    await editor.getByLabel('Name').fill('');
    await dismiss(page, editor, touch);
    await expect(editor).toBeVisible();
    await expect(editor.getByRole('alert')).toContainText('Add a name');
    await press(editor.getByRole('button', { name: 'Cancel', exact: true }).last(), touch);
    await expect(editor).toHaveCount(0);
    expect(await savedSheetJson(page), 'invalid close').toBe(before);

    // A new Ally draft closed without Save is not created.
    await press(list.getByRole('button', { name: '+ Add Ally' }), touch);
    const add = page.getByRole('dialog', { name: 'Add Ally', exact: true });
    await add.getByLabel('Name').fill('Fictional Draft Friend');
    await dismiss(page, add, touch);
    await expect(add).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'new draft').toBe(before);

    // A stale prompt never reverts a later edit: a close-save, then an unrelated pin hides the Undo.
    await openMaya();
    await editor.getByLabel('Description').fill('Saved by an outside close');
    await outside(page, editor, touch);
    await expect.poll(async () => (await ally(page, MAYA)).description).toBe('Saved by an outside close');
    await expect(page.locator(touch ? '.csm-toast' : '.cs-close-save-toast')).toBeVisible();
    await press(list.locator('.cs-ally-card', { hasText: 'Leo' }).getByRole('button', { name: /Pin/ }), touch);
    await expect.poll(async () => (await ally(page, 'steve-gratitude-leo')).pinnedToHeader).toBe(true);
    await expect(page.locator('.cs-close-save-toast')).toHaveCount(0);

    // Explicit Save still works, and everything survives a reload.
    await openMaya();
    await editor.getByLabel('Description').fill('Saved explicitly');
    await press(editor.getByRole('button', { name: 'Save', exact: true }), touch);
    await expect.poll(async () => (await ally(page, MAYA)).description).toBe('Saved explicitly');
    await page.reload({ waitUntil: 'load' });
    const reopened = await openList(page, 'Allies');
    await expect(reopened.locator('.cs-ally-card', { hasText: 'Maya' })).toContainText('Saved explicitly');
    expect((await ally(page, MAYA)).meaningfulDate).toBe(original.meaningfulDate);
  });

  test('editor-dismissal: a changed existing gear item saves on close with one Undo; Score launchers, links picker and absent scores save nothing', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const touch = testInfo.project.name === 'mobile-chromium';
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date().setHours(13, 0, 0, 0));
    await importFixture(page);
    const list = await openList(page, 'Inventory');
    const editor = page.getByRole('dialog', { name: 'Edit Inventory Item', exact: true });
    const openItem = async (name: string) => {
      // The phone lists gear as cards with an Edit button; the web rows open themselves.
      await press(touch
        ? list.locator('.cs-inv-card', { hasText: name }).first().getByRole('button', { name: 'Edit', exact: true })
        : list.locator('.cs-inventory-item', { hasText: name }).first(), touch);
      await expect(editor).toBeVisible();
    };

    // Both Score launchers on an unscored item open with a displayed default score; closing saves nothing.
    const before = await savedSheetJson(page);
    const launchers = list.getByRole('button', { name: /^Score/ });
    expect(await launchers.count()).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < 2; i += 1) {
      await press(launchers.nth(i), touch);
      await expect(editor).toBeVisible();
      await dismiss(page, editor, touch);
      await expect(editor).toHaveCount(0);
    }
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'Score launchers').toBe(before);
    expect((await item(page, 'loot-4')).alignment).toBeUndefined();

    // An unrelated edit to an unscored item, opened by Score, saves without inventing a score.
    await press(launchers.first(), touch);
    await editor.getByLabel('Description').fill('Choose the next fictional step alone');
    await dismiss(page, editor, touch);
    await expect.poll(async () => (await item(page, 'loot-4')).description).toBe('Choose the next fictional step alone');
    expect((await item(page, 'loot-4')).alignment).toBeUndefined();
    await undoToast(page, `Saved ${(await item(page, 'loot-4')).name}`, touch);
    await expect.poll(() => savedSheetJson(page)).toBe(before);

    // Links: toggling one in the picker and closing only the picker saves nothing yet.
    const original = await item(page, 'loot-2');
    await openItem('Connection');
    await press(editor.getByRole('button', { name: /^Links/ }), touch);
    const links = page.getByRole('dialog', { name: 'Links', exact: true });
    await expect(links).toBeVisible();
    await press(links.locator('button[aria-pressed="false"]').first(), touch);
    if (touch) await press(links.getByRole('button', { name: 'Close', exact: true }), true);
    else await page.keyboard.press('Escape');
    await expect(links).toHaveCount(0);
    await expect(editor).toBeVisible();
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'links picker dismissal').toBe(before);

    // Closing the editor saves the link once, keeps the score, and one Undo restores it exactly.
    await dismiss(page, editor, touch);
    await expect.poll(async () => ((await item(page, 'loot-2')).linkedIds ?? []).length).toBe((original.linkedIds ?? []).length + 1);
    expect((await item(page, 'loot-2')).alignment).toBe(original.alignment);
    await page.screenshot({ path: testInfo.outputPath(`editor-dismissal-gear-toast-${touch ? 390 : 1440}.png`) });
    await undoToast(page, `Saved ${original.name}`, touch);
    await expect.poll(() => item(page, 'loot-2')).toEqual(original);

    // A score change saves on close and survives reload; Cancel and a new draft save nothing.
    await openItem('Connection');
    await editor.getByRole('slider').fill('55');
    await outside(page, editor, touch);
    await expect.poll(async () => (await item(page, 'loot-2')).alignment).toBe(55);
    const afterScore = await savedSheetJson(page);
    await openItem('Connection');
    await editor.getByLabel('Description').fill('Discard me');
    await press(editor.getByRole('button', { name: 'Cancel', exact: true }).last(), touch);
    await expect(editor).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await savedSheetJson(page), 'gear Cancel').toBe(afterScore);
    await page.reload({ waitUntil: 'load' });
    expect((await item(page, 'loot-2')).alignment).toBe(55);
    expect((await item(page, 'loot-4')).alignment).toBeUndefined();
  });
});
