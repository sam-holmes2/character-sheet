import type { Locator, Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';

/**
 * CS-186: on a blank visitor sheet, add, rename, describe and level every Skill, Enemy, Weapon,
 * Armor piece and Ally by hand, each save one Undo step, and see it all after reload with no AI.
 * Skill and Enemy pop-outs keep typed edits on Escape, X and outside click (CS-5). Fictional data only.
 */
test.use({ welcomeSeen: false });

type SavedRow = { id: string; name: string; playerText?: { name?: string; description?: string } };
type SavedSkill = SavedRow & { classArtKey: string; mastery: number };
type SavedEnemy = SavedRow & { creatureKey: string; rank: number; hp: number };
type SavedItem = { id: string; kind: 'loot' | 'essential'; name: string; description: string; alignment?: number };
type SavedAlly = { id: string; name: string; description: string } & Record<string, unknown>;
type Saved = { skills: SavedSkill[]; enemies: SavedEnemy[]; inventory: SavedItem[]; allies: SavedAlly[] };

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}

/** Rows by the name the grid shows (playerText over the stored name, as catalogueView.ts). */
const shown = <T extends SavedRow>(rows: T[], name: string) => rows.filter((r) => (r.playerText?.name ?? r.name) === name);
const byId = <T extends { id: string }>(rows: T[], id: string) => rows.find((r) => r.id === id);

async function undoOnce(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
}

async function closeAll(page: Page) {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i += 1) await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Desktop: the Home panel (CS-169). Phone: the header Enemy pin's "Open Enemies" (as manual-roster.spec.ts). */
async function openEnemies(page: Page, phone: boolean) {
  if (phone) {
    if ((await saved(page)).enemies.length === 0) {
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

/** Both widths: the sheet overview's Ally and Inventory links (as sheet-navigation.spec.ts). */
async function openFromOverview(page: Page, link: 'Ally' | 'Inventory', destination: 'Allies' | 'Inventory') {
  await page.getByRole('button', { name: 'Open Character Sheet', exact: true }).click();
  await page.getByRole('dialog', { name: 'Character Sheet', exact: true }).getByRole('button', { name: new RegExp('^' + link) }).click();
  const view = page.getByRole('dialog', { name: new RegExp('^' + destination) });
  await expect(view).toBeVisible();
  return view;
}

async function openCard(page: Page, view: Locator, text: string, kind: 'skill' | 'enemy') {
  await view.locator('.cs-class-grid .cs-class-card', { hasText: text }).click();
  const pop = page.getByRole('dialog', { name: `${kind} details` });
  await expect(pop).toBeVisible();
  return pop;
}

type Close = 'Escape' | 'X' | 'outside click';

async function closePop(page: Page, pop: Locator, how: Close) {
  if (how === 'Escape') await page.keyboard.press('Escape');
  else if (how === 'X') await pop.getByRole('button', { name: 'Close', exact: true }).click();
  else await page.mouse.click(8, 8);
  await expect(pop).toHaveCount(0);
}

test.describe('manual-edit (CS-186)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('manual-edit: a visitor adds, renames, describes and levels Skills, Enemies, Weapons, Armor and Allies by hand', async ({ page }, testInfo) => {
    // Five kinds, a dozen saves with their Undos and five reloads.
    test.setTimeout(testInfo.timeout * 6);
    page.setDefaultTimeout(8000);
    const phone = testInfo.project.name === 'mobile-chromium';
    // The phone pop-out fills the screen, so it has no outside to click (manual-roster.spec.ts).
    const closes: Close[] = phone ? ['Escape', 'X'] : ['Escape', 'X', 'outside click'];
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
    const origin = new URL(page.url()).origin;
    const reload = async () => {
      await page.reload({ waitUntil: 'load' });
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };

    // --- Skills: stock picker and from scratch, each Add one Undo step.
    let skills = await openSkills(page, phone);
    const skillIds = new Set((await saved(page)).skills.map((s) => s.id));
    const addSkill = skills.getByRole('form', { name: 'Add Skill' });
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    await addSkill.getByLabel('Class').selectOption({ index: 1 });
    const stockSkillName = (await addSkill.getByLabel('Skill name').getAttribute('placeholder'))!;
    expect(stockSkillName).toBeTruthy();
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await saved(page)).skills.length).toBe(skillIds.size + 1);
    const stockSkill = (await saved(page)).skills.find((s) => !skillIds.has(s.id))!;
    expect(stockSkill).toMatchObject({ name: stockSkillName });
    expect(stockSkill.classArtKey).not.toBe('');
    await undoOnce(page);
    await expect.poll(async () => (await saved(page)).skills.length).toBe(skillIds.size);
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    await addSkill.getByLabel('Class').selectOption({ index: 1 });
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await saved(page)).skills.length).toBe(skillIds.size + 1);

    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    await expect(addSkill.getByLabel('Class')).toHaveValue('');
    await addSkill.getByLabel('Skill name').fill('Tide Reading');
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => shown((await saved(page)).skills, 'Tide Reading')).toHaveLength(1);
    const skillId = shown((await saved(page)).skills, 'Tide Reading')[0]!.id;
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).skills, skillId)).toBeUndefined();
    await skills.getByRole('button', { name: '+ Add Skill' }).click();
    await addSkill.getByLabel('Skill name').fill('Tide Reading');
    await addSkill.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => shown((await saved(page)).skills, 'Tide Reading')).toHaveLength(1);
    const customSkillId = shown((await saved(page)).skills, 'Tide Reading')[0]!.id;

    // Mastery slider: one save, one Undo.
    let pop = await openCard(page, skills, 'Tide Reading', 'skill');
    await pop.getByRole('slider', { name: 'Skill tier' }).fill('2');
    await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.mastery).toBeGreaterThan(0);
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.mastery).toBe(0);
    await pop.getByRole('slider', { name: 'Skill tier' }).fill('2');
    await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.mastery).toBeGreaterThan(0);
    const mastery = byId((await saved(page)).skills, customSkillId)!.mastery;
    await closeAll(page);

    // Each close path keeps typed text: shown on reopen, one Undo reverts it, and it survives reload.
    let skillName = 'Tide Reading';
    for (const how of closes) {
      const next = `Tide Reading by ${how}`;
      const description = `Reads the water, closed by ${how}.`;
      skills = await openSkills(page, phone);
      pop = await openCard(page, skills, skillName, 'skill');
      await pop.getByLabel('Skill name').fill(next);
      await pop.getByLabel('Skill description').fill(description);
      expect(await savedSheetJson(page)).not.toContain(next);
      await closePop(page, pop, how);
      await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.playerText).toMatchObject({ name: next, description });
      if (!(await skills.isVisible())) skills = await openSkills(page, phone);
      pop = await openCard(page, skills, next, 'skill');
      await expect(pop.getByLabel('Skill name')).toHaveValue(next);
      await expect(pop.getByLabel('Skill description')).toHaveValue(description);
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
      await undoOnce(page);
      await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.playerText?.name ?? 'Tide Reading').toBe(skillName);
      expect(byId((await saved(page)).skills, customSkillId)!.mastery).toBe(mastery);
      if (!(await skills.isVisible())) skills = await openSkills(page, phone);
      pop = await openCard(page, skills, skillName, 'skill');
      await pop.getByLabel('Skill name').fill(next);
      await pop.getByLabel('Skill description').fill(description);
      await closePop(page, pop, how);
      await expect.poll(async () => byId((await saved(page)).skills, customSkillId)!.playerText).toMatchObject({ name: next, description });
      await reload();
      skills = await openSkills(page, phone);
      await expect(skills.locator('.cs-class-grid')).toContainText(next);
      pop = await openCard(page, skills, next, 'skill');
      await expect(pop.getByLabel('Skill name')).toHaveValue(next);
      await expect(pop.getByLabel('Skill description')).toHaveValue(description);
      await closeAll(page);
      skillName = next;
    }

    // --- Enemies: stock picker and from scratch, each Add one Undo step.
    let enemies = await openEnemies(page, phone);
    const enemyIds = new Set((await saved(page)).enemies.map((e) => e.id));
    const addEnemy = enemies.getByRole('form', { name: 'Add Enemy' });
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await addEnemy.getByLabel('Creature').selectOption({ index: 1 });
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await saved(page)).enemies.length).toBe(enemyIds.size + 1);
    expect((await saved(page)).enemies.find((e) => !enemyIds.has(e.id))!.creatureKey).not.toBe('');
    await undoOnce(page);
    await expect.poll(async () => (await saved(page)).enemies.length).toBe(enemyIds.size);
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await addEnemy.getByLabel('Creature').selectOption({ index: 1 });
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => (await saved(page)).enemies.length).toBe(enemyIds.size + 1);

    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await expect(addEnemy.getByLabel('Creature')).toHaveValue('');
    await addEnemy.getByLabel('Enemy name').fill('Fog Wisp');
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => shown((await saved(page)).enemies, 'Fog Wisp')).toHaveLength(1);
    const enemyId = shown((await saved(page)).enemies, 'Fog Wisp')[0]!.id;
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).enemies, enemyId)).toBeUndefined();
    await enemies.getByRole('button', { name: '+ Add Enemy' }).click();
    await addEnemy.getByLabel('Enemy name').fill('Fog Wisp');
    await addEnemy.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(async () => shown((await saved(page)).enemies, 'Fog Wisp')).toHaveLength(1);
    const customEnemyId = shown((await saved(page)).enemies, 'Fog Wisp')[0]!.id;

    // Rank slider and HP: one save each, one Undo each; rank leaves HP alone (CS-204).
    pop = await openCard(page, enemies, 'Fog Wisp', 'enemy');
    const hp = byId((await saved(page)).enemies, customEnemyId)!.hp;
    await pop.getByRole('slider', { name: 'Enemy rank' }).fill('3');
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.rank).toBe(3);
    expect(byId((await saved(page)).enemies, customEnemyId)!.hp).toBe(hp);
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.rank).toBe(1);
    await pop.getByRole('slider', { name: 'Enemy rank' }).fill('3');
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.rank).toBe(3);
    await pop.getByRole('button', { name: 'Strike -10 HP' }).click();
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.hp).toBe(hp - 10);
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.hp).toBe(hp);
    await pop.getByRole('button', { name: 'Strike -10 HP' }).click();
    await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.hp).toBe(hp - 10);
    expect(byId((await saved(page)).enemies, customEnemyId)!.rank).toBe(3);
    await closeAll(page);

    let enemyName = 'Fog Wisp';
    for (const how of closes) {
      const next = `Fog Wisp by ${how}`;
      const description = `Drifts in at dusk, closed by ${how}.`;
      enemies = await openEnemies(page, phone);
      pop = await openCard(page, enemies, enemyName, 'enemy');
      await pop.getByLabel('Enemy name').fill(next);
      await pop.getByLabel('Enemy description').fill(description);
      expect(await savedSheetJson(page)).not.toContain(next);
      await closePop(page, pop, how);
      await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.playerText).toMatchObject({ name: next, description });
      if (!(await enemies.isVisible())) enemies = await openEnemies(page, phone);
      pop = await openCard(page, enemies, next, 'enemy');
      await expect(pop.getByLabel('Enemy name')).toHaveValue(next);
      await expect(pop.getByLabel('Enemy description')).toHaveValue(description);
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
      await undoOnce(page);
      await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.playerText?.name ?? 'Fog Wisp').toBe(enemyName);
      expect(byId((await saved(page)).enemies, customEnemyId)).toMatchObject({ rank: 3, hp: hp - 10 });
      if (!(await enemies.isVisible())) enemies = await openEnemies(page, phone);
      pop = await openCard(page, enemies, enemyName, 'enemy');
      await pop.getByLabel('Enemy name').fill(next);
      await pop.getByLabel('Enemy description').fill(description);
      await closePop(page, pop, how);
      await expect.poll(async () => byId((await saved(page)).enemies, customEnemyId)!.playerText).toMatchObject({ name: next, description });
      await reload();
      enemies = await openEnemies(page, phone);
      await expect(enemies.locator('.cs-class-grid')).toContainText(next);
      pop = await openCard(page, enemies, next, 'enemy');
      await expect(pop.getByLabel('Enemy name')).toHaveValue(next);
      await expect(pop.getByLabel('Enemy description')).toHaveValue(description);
      await expect(pop.getByRole('slider', { name: 'Enemy rank' })).toHaveValue('3');
      await closeAll(page);
      enemyName = next;
    }

    // --- Weapons and Armor: add from scratch, then rename, describe and move alignment in one save.
    for (const gear of [
      { kind: 'loot', add: '+ Add Weapon', metric: 'Alignment', first: 'Ember Quill', renamed: 'Ember Quill of Patience' },
      { kind: 'essential', add: '+ Add Armor', metric: 'Sufficiency', first: 'Moss Cloak', renamed: 'Moss Cloak of Quiet' },
    ] as const) {
      let inventory = await openFromOverview(page, 'Inventory', 'Inventory');
      const before = (await saved(page)).inventory.length;
      const addDialog = page.getByRole('dialog', { name: 'Add Inventory Item' });
      const addOnce = async () => {
        await inventory.getByRole('button', { name: gear.add, exact: true }).click();
        await addDialog.getByRole('button', { name: 'Custom item' }).click();
        await addDialog.getByRole('combobox', { name: 'Name' }).fill(gear.first);
        await addDialog.getByRole('textbox', { name: 'Description' }).fill('A fictional piece made by hand.');
        await addDialog.getByRole('slider', { name: gear.metric }).fill('30');
        expect(await savedSheetJson(page)).not.toContain(gear.first);
        await addDialog.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(addDialog).toHaveCount(0);
        await expect.poll(async () => (await saved(page)).inventory.filter((i) => i.name === gear.first)).toHaveLength(1);
      };
      await addOnce();
      expect((await saved(page)).inventory.find((i) => i.name === gear.first))
        .toMatchObject({ kind: gear.kind, description: 'A fictional piece made by hand.', alignment: 30 });
      await undoOnce(page);
      await expect.poll(async () => (await saved(page)).inventory.length).toBe(before);
      await addOnce();
      const itemId = (await saved(page)).inventory.find((i) => i.name === gear.first)!.id;

      const edit = async () => {
        await inventory.locator('.cs-inv-card', { hasText: gear.first }).getByRole('button', { name: 'Edit', exact: true }).click();
        const editor = page.getByRole('dialog', { name: 'Edit Inventory Item' });
        await expect(editor.getByRole('combobox', { name: 'Name' })).toHaveValue(gear.first);
        await editor.getByRole('combobox', { name: 'Name' }).fill(gear.renamed);
        await editor.getByRole('textbox', { name: 'Description' }).fill('Renamed and rewritten by hand.');
        await editor.getByRole('slider', { name: gear.metric }).fill('85');
        await editor.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(editor).toHaveCount(0);
        await expect.poll(async () => byId((await saved(page)).inventory, itemId))
          .toMatchObject({ name: gear.renamed, description: 'Renamed and rewritten by hand.', alignment: 85 });
      };
      await edit();
      // One Undo puts name, description and alignment back together.
      await undoOnce(page);
      await expect.poll(async () => byId((await saved(page)).inventory, itemId))
        .toMatchObject({ name: gear.first, description: 'A fictional piece made by hand.', alignment: 30 });
      await edit();

      await reload();
      inventory = await openFromOverview(page, 'Inventory', 'Inventory');
      const card = inventory.locator('.cs-inv-card', { hasText: gear.renamed });
      await expect(card).toContainText('Renamed and rewritten by hand.');
      await expect(card).toContainText(`${gear.metric}: 85%`);
      await card.getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Edit Inventory Item' });
      await expect(editor.getByRole('combobox', { name: 'Name' })).toHaveValue(gear.renamed);
      await expect(editor.getByRole('slider', { name: gear.metric })).toHaveValue('85');
      await closeAll(page);
    }

    // --- Allies: free to add, rename and describe, with no level, cost or slider (c_d168fda418).
    let allies = await openFromOverview(page, 'Ally', 'Allies');
    const allyCount = (await saved(page)).allies.length;
    const addAlly = page.getByRole('dialog', { name: 'Add Ally' });
    const addAllyOnce = async () => {
      await allies.getByRole('button', { name: '+ Add Ally' }).click();
      await expect(addAlly.getByRole('slider')).toHaveCount(0);
      await addAlly.getByRole('textbox', { name: 'Name' }).fill('Juniper the Heron');
      await addAlly.getByRole('textbox', { name: 'Description' }).fill('Waits by the pond for good news.');
      expect(await savedSheetJson(page)).not.toContain('Juniper the Heron');
      await addAlly.getByRole('button', { name: 'Claim & Save' }).click();
      await expect(addAlly).toHaveCount(0);
      await expect.poll(async () => (await saved(page)).allies.filter((a) => a.name === 'Juniper the Heron')).toHaveLength(1);
    };
    await addAllyOnce();
    await undoOnce(page);
    await expect.poll(async () => (await saved(page)).allies.length).toBe(allyCount);
    await addAllyOnce();
    const allyId = (await saved(page)).allies.find((a) => a.name === 'Juniper the Heron')!.id;

    const editAlly = async () => {
      await allies.locator('.cs-ally-card', { hasText: 'Juniper the Heron' }).getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Edit Ally' });
      await expect(editor.getByRole('slider')).toHaveCount(0);
      await editor.getByRole('textbox', { name: 'Name' }).fill('Juniper the Grey Heron');
      await editor.getByRole('textbox', { name: 'Description' }).fill('Waits by the pond and keeps watch.');
      await editor.getByRole('button', { name: 'Claim & Save' }).click();
      await expect(editor).toHaveCount(0);
      await expect.poll(async () => byId((await saved(page)).allies, allyId))
        .toMatchObject({ name: 'Juniper the Grey Heron', description: 'Waits by the pond and keeps watch.' });
    };
    await editAlly();
    await undoOnce(page);
    await expect.poll(async () => byId((await saved(page)).allies, allyId))
      .toMatchObject({ name: 'Juniper the Heron', description: 'Waits by the pond for good news.' });
    await editAlly();

    await reload();
    allies = await openFromOverview(page, 'Ally', 'Allies');
    await expect(allies.locator('.cs-ally-card', { hasText: 'Juniper the Grey Heron' })).toContainText('Waits by the pond and keeps watch.');
    await closeAll(page);

    // --- One last reload: every kind holds its last edit, each row once, ids unique.
    await reload();
    const after = await saved(page);
    expect(byId(after.skills, customSkillId)).toMatchObject({ classArtKey: '', mastery, playerText: { name: skillName } });
    expect(byId(after.enemies, customEnemyId)).toMatchObject({ creatureKey: '', rank: 3, hp: hp - 10, playerText: { name: enemyName } });
    expect(shown(after.skills, skillName)).toHaveLength(1);
    expect(shown(after.enemies, enemyName)).toHaveLength(1);
    expect(after.inventory.filter((i) => i.name === 'Ember Quill of Patience')).toHaveLength(1);
    expect(after.inventory.filter((i) => i.name === 'Moss Cloak of Quiet')).toHaveLength(1);
    const ally = byId(after.allies, allyId)!;
    expect(after.allies.filter((a) => a.name === 'Juniper the Grey Heron')).toHaveLength(1);
    for (const key of ['level', 'cost', 'price', 'xp', 'mastery', 'rank']) expect(ally).not.toHaveProperty(key);
    for (const list of [after.skills, after.enemies, after.inventory, after.allies] as { id: string }[][]) {
      expect(new Set(list.map((r) => r.id)).size).toBe(list.length);
    }

    // No AI: nothing left the app's own origin apart from Google sign-in and Drive (sync, faked in fixtures.ts).
    const sync = new Set(['https://accounts.google.com', 'https://www.googleapis.com']);
    expect(requests.filter((url) => url.startsWith('http') && ![origin, ...sync].includes(new URL(url).origin))).toEqual([]);
  });
});
