import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-235: the Ally editor's Artwork and the Inventory editor's linked Skills, Enemies & Quests open
 * as pop-outs over their editor, not native details. Keyboard opens each, Escape closes only the
 * pop-out and returns focus to its button, and the artwork choice, linked count and unsaved typed
 * text survive the return. Fictional blank sheet only, one desktop and one phone journey.
 * CS-387: every keyboard opening also proves Tab and Shift+Tab wrap inside the pop-out, and each
 * journey ends with one Escape back to the launcher and a second closing only the editor.
 */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type Saved = {
  allies: { id: string; name: string; artKey: string }[];
  inventory: { id: string; name: string; description: string; linkedIds?: string[] }[];
};

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}

async function startOwnSheet(page: Page) {
  page.setDefaultTimeout(8000);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

/** Both widths: the sheet overview's Ally and Inventory links (as manual-edit.spec.ts). */
async function openFromOverview(page: Page, link: 'Ally' | 'Inventory' | 'Enemy', destination: 'Allies' | 'Inventory' | 'Enemies') {
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: new RegExp('^' + link) }).click();
  const view = page.getByRole('dialog', { name: new RegExp('^' + destination) });
  await expect(view).toBeVisible();
  return view;
}

/** Keyboard opens the pop-out over its editor and focus moves into it, with nothing native left to expand. */
async function keyboardOpen(page: Page, editor: Locator, button: Locator, title: string) {
  await expect(editor.locator('details, summary')).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.focus();
  await page.keyboard.press('Enter');
  const pop = page.getByRole('dialog', { name: title, exact: true });
  await expect(pop).toBeVisible();
  await expect(pop.locator('.cs-detail-popout-panel')).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const box = (await pop.locator('.cs-detail-popout-panel').boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  await tabBoundaries(page, pop);
  return pop;
}

/**
 * CS-387: real Tab and Shift+Tab wrap at both ends without restoring focus by script. Tab from the
 * panel reaches Close, Shift+Tab from Close wraps to the last enabled control, and Tab from there
 * wraps back to Close. Focus never lands on the editor, the sheet or BODY.
 */
async function tabBoundaries(page: Page, pop: Locator) {
  const bounded = { timeout: 2000 };
  const controls = pop.locator('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href]');
  const close = pop.getByRole('button', { name: 'Close', exact: true });
  const last = controls.last();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused(bounded);
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused(bounded);
  expect(await pop.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused(bounded);
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused(bounded);
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused(bounded);
}

/** Escape closes only the pop-out; the editor stays and focus returns to the button. */
async function escapeBack(page: Page, editor: Locator, pop: Locator, button: Locator) {
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
}

/** CS-387: one Escape restores the launcher; a second closes only the editor, leaving its view open. */
async function escapeTwice(page: Page, view: Locator, editor: Locator, button: Locator, title: string) {
  const pop = await keyboardOpen(page, editor, button, title);
  await escapeBack(page, editor, pop, button);
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0, { timeout: 2000 });
  await expect(view).toBeVisible();
}

test.describe('Editor pop-outs (CS-235)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('editor-popouts: a visitor picks Ally artwork in a pop-out and Escape returns to the editor with typed text and the choice kept', async ({ page }) => {
    await startOwnSheet(page);
    const allies = await openFromOverview(page, 'Ally', 'Allies');
    await allies.getByRole('button', { name: '+ Add Ally' }).click();
    const editor = page.getByRole('dialog', { name: 'Add Ally' });
    await editor.getByRole('textbox', { name: 'Name' }).fill('Bramble the Hedgehog');
    await editor.getByRole('textbox', { name: 'Description' }).fill('Rolls up when the week gets loud.');

    const button = editor.getByRole('button', { name: /^Artwork · / });
    let pop = await keyboardOpen(page, editor, button, 'Artwork');
    const choice = pop.locator('button[aria-pressed="false"]').nth(1);
    const label = (await choice.getAttribute('title'))!;
    await choice.focus();
    await page.keyboard.press('Enter');
    await expect(pop.getByTitle(label, { exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(pop.locator('button[aria-pressed="true"]')).toHaveCount(1);
    await escapeBack(page, editor, pop, button);

    await expect(button).toHaveText(`Artwork · ${label}`);
    await expect(editor.getByRole('textbox', { name: 'Name' })).toHaveValue('Bramble the Hedgehog');
    await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Rolls up when the week gets loud.');
    expect(await savedSheetJson(page)).not.toContain('Bramble the Hedgehog');

    // Close and an outside click also return to the editor with the choice still shown.
    pop = await keyboardOpen(page, editor, button, 'Artwork');
    await expect(pop.locator('button[aria-pressed="true"]')).toHaveAttribute('title', label);
    await pop.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pop).toHaveCount(0);
    await expect(button).toBeFocused();
    pop = await keyboardOpen(page, editor, button, 'Artwork');
    await page.mouse.click(4, 4);
    await expect(pop).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(button).toHaveText(`Artwork · ${label}`);

    await editor.getByRole('button', { name: 'Claim & Save' }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).allies.filter((a) => a.name === 'Bramble the Hedgehog')).toHaveLength(1);

    // Reopening the saved Ally shows the same artwork.
    await allies.locator('.cs-ally-card', { hasText: 'Bramble the Hedgehog' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Ally' });
    await expect(edit.getByRole('button', { name: /^Artwork · / })).toHaveText(`Artwork · ${label}`);
    await escapeTwice(page, allies, edit, edit.getByRole('button', { name: /^Artwork · / }), 'Artwork');
  });

  test('editor-popouts: a visitor links Skills, Enemies and Quests in a pop-out and Escape returns to the editor with the count and typed text kept', async ({ page }) => {
    await startOwnSheet(page);
    // Build the same editable item and link targets with or without a starter catalogue.
    const enemies = await openFromOverview(page, 'Enemy', 'Enemies');
    await enemies.getByRole('button', { name: 'Skills', exact: true }).click();
    const skills = page.getByRole('dialog', { name: 'Skills', exact: true });
    for (const name of ['Tide Reading', 'Rope Splicing']) {
      await skills.getByRole('button', { name: '+ Add Skill' }).click();
      const form = skills.getByRole('form', { name: 'Add Skill' });
      await form.getByLabel('Skill name').fill(name);
      await form.getByRole('button', { name: 'Add', exact: true }).click();
      await expect.poll(() => savedSheetJson(page)).toContain(name);
    }
    await page.keyboard.press('Escape');
    await expect(skills).toHaveCount(0);
    const inventory = await openFromOverview(page, 'Inventory', 'Inventory');
    await inventory.getByRole('button', { name: '+ Add Weapon', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add Inventory Item' });
    await add.getByRole('button', { name: 'Custom item' }).click();
    await add.getByRole('combobox', { name: 'Name' }).fill('Ember Quill');
    await add.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(add).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('Ember Quill');
    await inventory.locator('.cs-inv-card', { hasText: 'Ember Quill' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit Inventory Item' });
    const itemName = await editor.getByRole('combobox', { name: 'Name' }).inputValue();
    const itemId = (await saved(page)).inventory.find((i) => i.name === itemName)!.id;
    const before = (await saved(page)).inventory.find((i) => i.id === itemId)!.linkedIds?.length ?? 0;
    await editor.getByRole('textbox', { name: 'Description' }).fill('Rewritten by hand before linking.');

    const button = editor.getByRole('button', { name: /^Linked Skills, Enemies & Quests/ });
    await expect(button).toHaveText(`Linked Skills, Enemies & Quests (${before})`);
    const pop = await keyboardOpen(page, editor, button, 'Linked Skills, Enemies & Quests');
    for (const _ of [0, 1]) {
      const target = pop.locator('button[aria-pressed="false"]').first();
      await target.focus();
      await page.keyboard.press('Enter');
    }
    await expect(pop.locator('button[aria-pressed="true"]')).toHaveCount(before + 2);
    await escapeBack(page, editor, pop, button);

    await expect(button).toHaveText(`Linked Skills, Enemies & Quests (${before + 2})`);
    await expect(editor.getByRole('combobox', { name: 'Name' })).toHaveValue(itemName);
    await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Rewritten by hand before linking.');
    expect(await savedSheetJson(page)).not.toContain('Rewritten by hand before linking.');

    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).inventory.find((i) => i.id === itemId))
      .toMatchObject({ description: 'Rewritten by hand before linking.' });
    expect((await saved(page)).inventory.find((i) => i.id === itemId)!.linkedIds).toHaveLength(before + 2);

    // Reopening the saved item shows the same count.
    await inventory.locator('.cs-inv-card', { hasText: itemName }).getByRole('button', { name: 'Edit', exact: true }).click();
    const reopened = page.getByRole('dialog', { name: 'Edit Inventory Item' });
    const relinks = reopened.getByRole('button', { name: /^Linked Skills/ });
    await expect(relinks).toHaveText(`Linked Skills, Enemies & Quests (${before + 2})`);
    await escapeTwice(page, inventory, reopened, relinks, 'Linked Skills, Enemies & Quests');
  });
});
