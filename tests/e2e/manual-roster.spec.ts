import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-244: on a blank visitor sheet, add a Skill and an Enemy from scratch, rename and describe them,
 * move mastery and threat, Undo each save and reload, all without AI. Fictional data only.
 */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;
type SavedRow = { id: string; name: string; playerText?: { name?: string; description?: string } };
type SavedSkill = SavedRow & { classArtKey: string; mastery: number };
type SavedEnemy = SavedRow & { creatureKey: string; rank: number };
type Saved = { skills: SavedSkill[]; enemies: SavedEnemy[] };

async function startOwnSheet(page: Page) {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}

/** Rows by the name the grid shows (playerText over the stored name, as catalogueView.ts). */
const shown = <T extends SavedRow>(rows: T[], name: string) => rows.filter((r) => (r.playerText?.name ?? r.name) === name);

/** Desktop: the Home panel (CS-169). Phone: the header Enemy pin's "Open Enemies". */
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

async function openCard(page: Page, view: import('@playwright/test').Locator, text: string, kind: 'skill' | 'enemy') {
  await view.locator('.cs-class-grid .cs-class-card', { hasText: text }).click();
  const pop = page.getByRole('dialog', { name: `${kind} details` });
  await expect(pop).toBeVisible();
  return pop;
}

async function closeAll(page: Page) {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function undoOnce(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
}

test.describe('Manual Skills and Enemies (CS-244)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('a visitor adds, renames, describes and levels a Skill and an Enemy by hand', async ({ page }, testInfo) => {
    // Long journey (two adds, six saves, their Undos and a reload): triple the timeout so load cannot cut it off.
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await startOwnSheet(page);
    const origin = new URL(page.url()).origin;

    // Add a Skill from scratch: nothing saves before Add, Add is one Undo step.
    let skills = await openSkills(page, phone);
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    const addSkill = skills.getByRole('form', { name: 'Add Skill' });
    await expect(addSkill.getByLabel('Class')).toHaveValue('');
    await addSkill.getByLabel('Skill name').fill('Lantern Craft');
    expect(await savedSheetJson(page)).not.toContain('Lantern Craft');
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(skills.locator('.cs-class-grid')).toContainText('Lantern Craft');
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Craft');
    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Lantern Craft');
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    await addSkill.getByLabel('Skill name').fill('Lantern Craft');
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Craft');

    // Rename and describe, then Escape: the typed edits save as one Undo step.
    let pop = await openCard(page, skills, 'Lantern Craft', 'skill');
    await pop.getByLabel('Skill name').fill('Lantern Weaving');
    await pop.getByLabel('Skill description').fill('Mends light by hand.');
    expect(await savedSheetJson(page)).not.toContain('Lantern Weaving');
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Weaving');
    expect(await savedSheetJson(page)).toContain('Mends light by hand.');
    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Lantern Weaving');
    expect(await savedSheetJson(page)).not.toContain('Mends light by hand.');
    expect(shown((await saved(page)).skills, 'Lantern Craft')).toHaveLength(1);

    // Rename again, move mastery mid-edit (its own save), then X: the typed text survived the re-render.
    await closeAll(page);
    skills = await openSkills(page, phone);
    pop = await openCard(page, skills, 'Lantern Craft', 'skill');
    await pop.getByLabel('Skill name').fill('Lantern Weaving');
    await pop.getByLabel('Skill description').fill('Mends light by hand.');
    await pop.getByRole('slider', { name: 'Skill tier' }).fill('3');
    await expect.poll(async () => shown((await saved(page)).skills, 'Lantern Craft')[0]?.mastery ?? 0).toBeGreaterThan(0);
    await expect(pop.getByLabel('Skill name')).toHaveValue('Lantern Weaving');
    await expect(pop.getByLabel('Skill description')).toHaveValue('Mends light by hand.');
    await pop.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pop).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Weaving');
    const mastery = shown((await saved(page)).skills, 'Lantern Weaving')[0]!.mastery;
    expect(mastery).toBeGreaterThan(0);

    // Undo the text save only: mastery stays. Then save the text again with the pop-out's own Save.
    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Lantern Weaving');
    expect(shown((await saved(page)).skills, 'Lantern Craft')[0]!.mastery).toBe(mastery);
    await closeAll(page);
    skills = await openSkills(page, phone);
    pop = await openCard(page, skills, 'Lantern Craft', 'skill');
    await pop.getByLabel('Skill name').fill('Lantern Weaving');
    await pop.getByLabel('Skill description').fill('Mends light by hand.');
    await pop.getByRole('button', { name: 'Save skill text' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Weaving');
    // Undo the mastery save from the pop-out's Undo after a fresh tier move, then move it back.
    await pop.getByRole('slider', { name: 'Skill tier' }).fill('4');
    await expect.poll(async () => shown((await saved(page)).skills, 'Lantern Weaving')[0]!.mastery).toBeGreaterThan(mastery);
    await pop.getByRole('button', { name: 'Undo last edit' }).click();
    await expect.poll(async () => shown((await saved(page)).skills, 'Lantern Weaving')[0]!.mastery).toBe(mastery);
    expect(await savedSheetJson(page)).toContain('Lantern Weaving');
    await pop.getByRole('button', { name: 'Close', exact: true }).click();

    // Enemies: the existing CS-169 Add Enemy flow, from scratch, with its Undo.
    const enemies = page.getByRole('dialog', { name: 'Enemies' });
    await page.getByRole('dialog', { name: 'Skills' }).getByRole('button', { name: 'Enemies', exact: true }).click();
    await expect(enemies).toBeVisible();
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    const addEnemy = enemies.getByRole('form', { name: 'Add Enemy' });
    await expect(addEnemy.getByLabel('Creature')).toHaveValue('');
    await addEnemy.getByLabel('Enemy name').fill('Paper Lantern');
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Paper Lantern');
    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Paper Lantern');
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await addEnemy.getByLabel('Enemy name').fill('Paper Lantern');
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Paper Lantern');

    // Threat: the rank slider is one save, and Undo puts rank I back.
    pop = await openCard(page, enemies, 'Paper Lantern', 'enemy');
    await pop.getByRole('slider', { name: 'Enemy rank' }).fill('3');
    await expect.poll(async () => shown((await saved(page)).enemies, 'Paper Lantern')[0]?.rank).toBe(3);
    await undoOnce(page);
    await expect.poll(async () => shown((await saved(page)).enemies, 'Paper Lantern')[0]?.rank).toBe(1);
    await pop.getByRole('slider', { name: 'Enemy rank' }).fill('3');
    await expect.poll(async () => shown((await saved(page)).enemies, 'Paper Lantern')[0]?.rank).toBe(3);

    // Rename and describe, then close by outside click (desktop) or Escape (the phone pop-out fills the screen).
    await pop.getByLabel('Enemy name').fill('Paper Moth');
    await pop.getByLabel('Enemy description').fill('Flutters at the edge of sleep.');
    expect(await savedSheetJson(page)).not.toContain('Paper Moth');
    if (phone) await page.keyboard.press('Escape');
    else await page.mouse.click(8, 8);
    await expect(pop).toHaveCount(0);
    await expect.poll(() => savedSheetJson(page)).toContain('Paper Moth');
    expect(await savedSheetJson(page)).toContain('Flutters at the edge of sleep.');
    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Paper Moth');
    expect(shown((await saved(page)).enemies, 'Paper Lantern')[0]?.rank).toBe(3);
    await closeAll(page);
    let view = await openEnemies(page, phone);
    pop = await openCard(page, view, 'Paper Lantern', 'enemy');
    await pop.getByLabel('Enemy name').fill('Paper Moth');
    await pop.getByLabel('Enemy description').fill('Flutters at the edge of sleep.');
    await pop.getByRole('button', { name: 'Close', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Paper Moth');

    // Reload: every change is there, each row once, ids unique, both custom.
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    view = await openEnemies(page, phone);
    await expect(view.locator('.cs-class-grid')).toContainText('Paper Moth');
    pop = await openCard(page, view, 'Paper Moth', 'enemy');
    await expect(pop.getByLabel('Enemy name')).toHaveValue('Paper Moth');
    await expect(pop.getByLabel('Enemy description')).toHaveValue('Flutters at the edge of sleep.');
    await expect(pop.getByRole('slider', { name: 'Enemy rank' })).toHaveValue('3');
    await closeAll(page);
    view = await openSkills(page, phone);
    await expect(view.locator('.cs-class-grid')).toContainText('Lantern Weaving');
    pop = await openCard(page, view, 'Lantern Weaving', 'skill');
    await expect(pop.getByLabel('Skill description')).toHaveValue('Mends light by hand.');
    await closeAll(page);

    const after = await saved(page);
    const [skill] = shown(after.skills, 'Lantern Weaving');
    const [enemy] = shown(after.enemies, 'Paper Moth');
    expect(shown(after.skills, 'Lantern Weaving')).toHaveLength(1);
    expect(shown(after.enemies, 'Paper Moth')).toHaveLength(1);
    expect(shown(after.skills, 'Lantern Craft')).toHaveLength(0);
    expect(shown(after.enemies, 'Paper Lantern')).toHaveLength(0);
    expect(skill).toMatchObject({ classArtKey: '', mastery, playerText: { description: 'Mends light by hand.' } });
    expect(enemy).toMatchObject({ creatureKey: '', rank: 3, playerText: { description: 'Flutters at the edge of sleep.' } });
    expect(new Set(after.skills.map((s) => s.id)).size).toBe(after.skills.length);
    expect(new Set(after.enemies.map((e) => e.id)).size).toBe(after.enemies.length);

    // No AI: nothing left the app's own origin apart from Google sign-in and Drive (sync, faked in fixtures.ts).
    const sync = new Set(['https://accounts.google.com', 'https://www.googleapis.com']);
    expect(requests.filter((url) => url.startsWith('http') && ![origin, ...sync].includes(new URL(url).origin))).toEqual([]);
  });
});
