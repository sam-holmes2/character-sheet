import { expect, savedSheetJson, test } from './fixtures';
import { addToRoster, openCard, openRoster, startBlank } from './sections';

/**
 * CS-234: Sheet notes (Skill and Enemy) and the Quest edit groups open as pop-outs from the detail
 * drawer, not native details. Keyboard opens each, Escape returns focus to its button, closing keeps
 * the drawer open and typed text intact, and a Sensitive Quest's pop-out keeps the privacy mark.
 * Fictional data only, one desktop and one phone journey.
 */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;
type Locator = import('@playwright/test').Locator;
type SavedQuest = { title: string; priority: number; dueTime?: string; nextStep?: string; doneWhen?: string; whyItMatters?: string };

async function startOwnSheet(page: Page) {
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function savedQuest(page: Page, title: string): Promise<SavedQuest | undefined> {
  const json = await savedSheetJson(page);
  if (!json) return undefined;
  return (JSON.parse(json) as { quests: SavedQuest[] }).quests.find((q) => q.title === title);
}

/** Keyboard opens the pop-out and it takes focus; Escape closes only it and focus returns to the button. */
async function keyboardRoundTrip(page: Page, drawer: Locator, button: Locator, title: string) {
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.focus();
  await page.keyboard.press('Enter');
  const pop = page.getByRole('dialog', { name: title });
  await expect(pop).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(pop.locator('.cs-detail-popout-panel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
}

/** The Sheet notes pop-out shows the saved glossary text once the player has typed their own. */
async function checkSheetNotes(page: Page, drawer: Locator, kind: 'Skill' | 'Enemy', name: string, own: string) {
  await expect(drawer.locator('details')).toHaveCount(0);
  await drawer.getByRole('textbox', { name: 'Description', exact: true }).fill(own);
  await drawer.getByRole('button', { name: `Save ${kind.toLowerCase()} text` }).click();
  const notes = drawer.getByRole('button', { name: 'Sheet notes', exact: true });
  await expect(notes).toBeVisible();
  await keyboardRoundTrip(page, drawer, notes, `${name} sheet notes`);

  await notes.click();
  const pop = page.getByRole('dialog', { name: `${name} sheet notes` });
  const text = pop.locator('.cs-detail-popout-notes');
  await expect(text).not.toBeEmpty();
  await expect(text).not.toHaveText(own);
  await pop.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(pop).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue(own);
}

test.describe('Drawer pop-outs (CS-234)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('drawer-popouts: a visitor reads Skill sheet notes in a pop-out and Escape returns focus to the drawer', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const skills = await openRoster(page, 'skill', phone);
    await addToRoster(page, skills, 'skill', phone, { pick: 1, name: 'Lantern Craft' });
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Craft');
    const drawer = await openCard(page, skills, 'Lantern Craft', 'skill', phone);
    await checkSheetNotes(page, drawer, 'Skill', 'Lantern Craft', 'Lights the way home');
  });

  test('drawer-popouts: a visitor reads Enemy sheet notes in a pop-out and Escape returns focus to the drawer', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const enemies = await openRoster(page, 'enemy', phone);
    await addToRoster(page, enemies, 'enemy', phone, { pick: 'ghost', name: 'Mirror Gremlin' });
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');
    const enemyDrawer = await openCard(page, enemies, 'Mirror Gremlin', 'enemy', phone);
    await checkSheetNotes(page, enemyDrawer, 'Enemy', 'Mirror Gremlin', 'Hides in the hall mirror');
  });

  test('drawer-popouts: a visitor edits Quest schedule, priority, purpose and completion criteria in pop-outs without losing typed text', async ({ page }) => {
    test.slow();
    const viewport = page.viewportSize()!;
    await startOwnSheet(page);

    // The quest board adds and opens at a wide window; the phone run then narrows with the drawer open.
    await page.setViewportSize({ width: 1000, height: 800 });
    const board = page.getByRole('region', { name: 'Quests' });
    await board.getByRole('button', { name: '+ Add quest' }).click();
    const add = board.getByRole('form', { name: 'Add quest' });
    await add.getByLabel('New quest title').fill('Water the ferns');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await savedQuest(page, 'Water the ferns'))?.priority).toBe(1);
    await page.getByRole('button', { name: 'Water the ferns', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'quest details' });
    await expect(drawer).toBeVisible();
    await page.setViewportSize(viewport);
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('details')).toHaveCount(0);

    await drawer.getByLabel('Next Step').fill('Fill the watering can');

    // Schedule & priority: keyboard round trip, then edits survive closing and reopening the pop-out.
    const schedule = drawer.getByRole('button', { name: 'Schedule & priority', exact: true });
    await keyboardRoundTrip(page, drawer, schedule, 'Schedule & priority');
    await schedule.click();
    let pop = page.getByRole('dialog', { name: 'Schedule & priority' });
    await pop.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('3');
    await pop.getByLabel('Due Time', { exact: true }).fill('18:30');
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(schedule).toBeFocused();
    await expect(drawer.getByLabel('Next Step')).toHaveValue('Fill the watering can');
    await schedule.click();
    await expect(pop.getByRole('combobox', { name: 'Priority', exact: true })).toHaveValue('3');
    await expect(pop.getByLabel('Due Time', { exact: true })).toHaveValue('18:30');
    await pop.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pop).toHaveCount(0);
    await expect(drawer).toBeVisible();

    // Marking the Quest Sensitive keeps typed text and carries the privacy mark into its pop-out.
    // The chat already knows something about it, so it says that can still be sent, and forgets it on a tap.
    const notes = (change?: object) => page.evaluate((c) => new Promise<string>((ok) => {
      const open = indexedDB.open('character_sheet_v2');
      open.onsuccess = () => {
        const store = open.result.transaction('kv', 'readwrite').objectStore('kv');
        if (c) store.put(c, 'companion');
        const get = store.get('companion');
        get.onsuccess = () => { open.result.close(); ok(JSON.stringify(get.result?.facts ?? [])); };
      };
    }), change);
    await notes({ interview: 'done', facts: [{ id: 'f1', text: 'Waters the ferns for a neighbour', at: '2026-12-20T10:00:00.000Z', chatId: 'c', said: 'watering ferns' }, { id: 'f2', text: 'Likes tea', at: '2026-12-20T10:00:00.000Z', chatId: 'c', said: 'tea' }], style: '' });
    await expect(drawer.getByText('may still be sent to Google')).toHaveCount(0);
    await drawer.getByTestId('sensitive-toggle').click();
    await expect(drawer.getByTestId('sensitive-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.getByText('may still be sent to Google')).toBeVisible();
    await expect(drawer.getByText('Likes tea')).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Forget this' }).click();
    await expect(drawer.getByText('Waters the ferns for a neighbour')).toHaveCount(0);
    expect(await notes()).not.toContain('ferns');
    expect(await notes()).toContain('Likes tea');
    await expect(drawer.getByLabel('Next Step')).toHaveValue('Fill the watering can');

    // Purpose & completion criteria: keyboard round trip, then an outside click closes only the pop-out.
    const purpose = drawer.getByRole('button', { name: 'Purpose & completion criteria', exact: true });
    await keyboardRoundTrip(page, drawer, purpose, 'Purpose & completion criteria');
    await purpose.click();
    pop = page.getByRole('dialog', { name: 'Purpose & completion criteria' });
    await expect(pop.locator('.cs-detail-popout-panel')).toHaveAttribute('data-sensitive', '');
    await page.evaluate(() => {
      localStorage.setItem('cs-sensitive-hidden', '1');
      window.dispatchEvent(new Event('cs-sensitive-change'));
    });
    await expect(pop.locator('.cs-detail-popout-panel')).toHaveClass(/cs-redacted/);
    await pop.getByLabel('Done When').fill('Every fern is damp');
    await pop.getByLabel('Why It Matters').fill('The hallway stays green');
    await page.mouse.click(4, 4);
    await expect(pop).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await purpose.click();
    await expect(pop.getByLabel('Done When')).toHaveValue('Every fern is damp');
    await pop.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pop).toHaveCount(0);

    // Nothing saved yet; Save writes every typed field from the drawer and both pop-outs.
    expect((await savedQuest(page, 'Water the ferns'))?.priority).toBe(1);
    await drawer.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect
      .poll(async () => {
        const q = await savedQuest(page, 'Water the ferns');
        return q && [q.priority, q.dueTime, q.nextStep, q.doneWhen, q.whyItMatters];
      })
      .toEqual([3, '18:30', 'Fill the watering can', 'Every fern is damp', 'The hallway stays green']);
    await page.reload({ waitUntil: 'load' });
    expect((await savedQuest(page, 'Water the ferns'))?.priority).toBe(3);
  });
});
