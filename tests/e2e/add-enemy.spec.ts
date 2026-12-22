import { expect, savedSheetJson, test } from './fixtures';

/** CS-169: a visitor adds Enemies where Home says they can, from Enemies and from the Inbox. Fictional data only. */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;

async function startOwnSheet(page: Page) {
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function openEnemies(page: Page) {
  await page.getByRole('region', { name: 'Enemies' }).getByRole('button', { name: /Enemies/ }).click();
  return page.getByRole('dialog', { name: 'Enemies' });
}

async function undoOnce(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
}

test.describe('Add Enemy (CS-169)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'desktop Inbox outliner and Enemies view');
  });

  test('a visitor adds an Enemy from Enemies and one from the Inbox, and both survive reload', async ({ page }) => {
    // Long journey (two adds, two Undos, a re-triage and a reload): triple the timeout so load cannot cut it off.
    test.slow();
    await startOwnSheet(page);

    // From Enemies: the picker offers the core bestiary, nothing saves before Add, Add is one Undo.
    let enemies = await openEnemies(page);
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    const form = enemies.getByRole('form', { name: 'Add Enemy' });
    const creature = form.getByLabel('Creature');
    await expect(creature.locator('option')).toHaveCount(19);
    await expect(creature.locator('option', { hasText: 'RUMINATION' })).toHaveCount(1);
    await creature.selectOption('ghost');
    await form.getByLabel('Enemy name').fill('Mirror Gremlin');
    expect(await savedSheetJson(page)).not.toContain('Mirror Gremlin');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(enemies.locator('.cs-class-grid')).toContainText('Mirror Gremlin');
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');

    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('Mirror Gremlin');
    await expect(enemies.locator('.cs-class-grid')).not.toContainText('Mirror Gremlin');

    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await form.getByLabel('Creature').selectOption('ghost');
    await form.getByLabel('Enemy name').fill('Mirror Gremlin');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');
    await enemies.getByRole('button', { name: /^Close/ }).click();
    await expect(enemies).toHaveCount(0);

    // From the Inbox: "New enemy: x" is proposed by local triage and applies only on Apply, with Undo.
    await page.getByLabel('Inbox bullet 1').fill('New enemy: Paper Tiger');
    await page.getByRole('button', { name: 'Triage outline' }).click();
    const diff = page.getByRole('region', { name: 'Proposed triage diff' });
    await expect(diff).toContainText('Add Enemy "Paper Tiger"');
    expect(await savedSheetJson(page)).not.toContain('"name":"Paper Tiger"');
    await diff.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Paper Tiger"');

    await undoOnce(page);
    await expect.poll(() => savedSheetJson(page)).not.toContain('"name":"Paper Tiger"');
    const pending = page.locator('.cs-inbox-item', { hasText: 'New enemy: Paper Tiger' });
    await pending.getByRole('button', { name: 'Triage' }).click();
    await expect(diff).toContainText('Add Enemy "Paper Tiger"');
    await diff.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Paper Tiger"');

    await page.reload({ waitUntil: 'load' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    enemies = await openEnemies(page);
    const grid = enemies.locator('.cs-class-grid');
    await expect(grid).toContainText('Mirror Gremlin');
    await expect(grid).toContainText('Paper Tiger');
    // Count saved rows by the name the grid shows (playerText over glossary), not raw string hits.
    type SavedEnemy = { id: string; name: string; creatureKey: string; playerText?: { name?: string } };
    const saved = JSON.parse(await savedSheetJson(page)) as { enemies: SavedEnemy[] };
    const shown = (name: string) => saved.enemies.filter((e) => (e.playerText?.name ?? e.name) === name);
    const [gremlin] = shown('Mirror Gremlin');
    const [tiger] = shown('Paper Tiger');
    expect(shown('Mirror Gremlin')).toHaveLength(1);
    expect(shown('Paper Tiger')).toHaveLength(1);
    expect(gremlin.id).not.toBe(tiger.id);
    expect(new Set(saved.enemies.map((e) => e.id)).size).toBe(saved.enemies.length);
    expect(gremlin).toMatchObject({ creatureKey: 'ghost', name: 'RUMINATION' });
    expect(tiger.creatureKey).toBe('');
  });
});
