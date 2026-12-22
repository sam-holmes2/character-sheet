import { expect, savedSheetJson, test } from './fixtures';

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
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function savedQuest(page: Page, title: string): Promise<SavedQuest | undefined> {
  const json = await savedSheetJson(page);
  if (!json) return undefined;
  return (JSON.parse(json) as { quests: SavedQuest[] }).quests.find((q) => q.title === title);
}

/** Desktop: the Home panel. Phone: the header Enemy pin's "Open Enemies". */
async function openEnemies(page: Page, phone: boolean) {
  if (phone) {
    const sheet = JSON.parse(await savedSheetJson(page));
    if (sheet.enemies.length === 0) {
      // No pin exists until the first Enemy is added.
      await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
      await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: /^Enemy/ }).click();
    } else {
      await page.locator('.csm-pins .cs-header-slot.is-enemy').click();
      await page.getByRole('button', { name: 'Open Enemies' }).click();
    }
  } else {
    await page.getByRole('region', { name: 'Enemies' }).getByRole('button', { name: /Enemies/ }).click();
  }
  const view = page.getByRole('dialog', { name: 'Enemies' });
  await expect(view).toBeVisible();
  return view;
}

/** Desktop: the Home panel. Phone: Enemies, then its Skills switch. */
async function openSkills(page: Page, phone: boolean) {
  if (phone) {
    const enemies = await openEnemies(page, true);
    await enemies.getByRole('button', { name: 'Skills', exact: true }).click();
  } else {
    await page.getByRole('region', { name: 'Skills' }).getByRole('button', { name: /Skills/ }).click();
  }
  const view = page.getByRole('dialog', { name: 'Skills' });
  await expect(view).toBeVisible();
  return view;
}

async function openCard(page: Page, view: Locator, text: string, kind: 'skill' | 'enemy') {
  await view.locator('.cs-class-grid .cs-class-card', { hasText: text }).click();
  const drawer = page.getByRole('dialog', { name: `${kind} details` });
  await expect(drawer).toBeVisible();
  return drawer;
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
  await drawer.getByLabel(`${kind} description`).fill(own);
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
  await expect(drawer.getByLabel(`${kind} description`)).toHaveValue(own);
}

test.describe('Drawer pop-outs (CS-234)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('drawer-popouts: a visitor reads Skill sheet notes in a pop-out and Escape returns focus to the drawer', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const skills = await openSkills(page, phone);
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    const addSkill = skills.getByRole('form', { name: 'Add Skill' });
    await addSkill.getByLabel('Class').selectOption({ index: 1 });
    await addSkill.getByLabel('Skill name').fill('Lantern Craft');
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Craft');
    const drawer = await openCard(page, skills, 'Lantern Craft', 'skill');
    await checkSheetNotes(page, drawer, 'Skill', 'Lantern Craft', 'Lights the way home');
  });

  test('drawer-popouts: a visitor reads Enemy sheet notes in a pop-out and Escape returns focus to the drawer', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const enemies = await openEnemies(page, phone);
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    const addEnemy = enemies.getByRole('form', { name: 'Add Enemy' });
    await addEnemy.getByLabel('Creature').selectOption('ghost');
    await addEnemy.getByLabel('Enemy name').fill('Mirror Gremlin');
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');
    const enemyDrawer = await openCard(page, enemies, 'Mirror Gremlin', 'enemy');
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
    await drawer.getByTestId('sensitive-toggle').click();
    await expect(drawer.getByTestId('sensitive-toggle')).toHaveAttribute('aria-pressed', 'true');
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
    await drawer.getByRole('button', { name: 'Save Quest Changes' }).click();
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
