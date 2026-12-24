import { createBlankSheet } from '../../src/domain/blankSheet';
import { SHARED_EXAMPLES } from '../../src/domain/sharedExamples';
import { expect, savedSheetJson, test } from './fixtures';
import { addToRoster, closeAll, importSheet, openCard, openRoster, openSection } from './sections';

/** CS-520: a new sheet starts empty, and each general example is added by one tap with nothing to fill in. */
test('examples: a new sheet holds none of them until each is tapped', async ({ page, isMobile }, info) => {
  const saved = async () => JSON.parse(await savedSheetJson(page));
  await page.goto('/?demo=steve');
  page.on('dialog', (d) => d.accept());
  await importSheet(page, { ...createBlankSheet('2026-12-22'), name: 'Mira' }, isMobile);
  await expect.poll(async () => (await saved()).name).toBe('Mira');
  const start = await saved();
  expect([start.allies, start.achievements, start.enemies, start.activityMenus]).toEqual([[], [], [], []]);
  await closeAll(page);

  const allies = await openSection(page, 'Allies', isMobile);
  await allies.getByRole('button', { name: '+ Add Ally' }).click();
  const form = page.getByRole('dialog', { name: 'Add Ally' });
  await expect(form.getByRole('group', { name: 'Examples to add' }).getByRole('button')).toHaveCount(SHARED_EXAMPLES.allies.length);
  await page.screenshot({ path: info.outputPath('allies.png') });
  await form.getByRole('button', { name: 'Add A close friend' }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(async () => (await saved()).allies.map((a: { name: string }) => a.name)).toEqual(['A close friend']);
  await allies.getByRole('button', { name: '+ Add Ally' }).click();
  await expect(form.getByRole('button', { name: 'Add A close friend' })).toHaveCount(0);
  await closeAll(page);

  const achievements = await openSection(page, 'Achievements', isMobile);
  await page.screenshot({ path: info.outputPath('achievements.png') });
  await achievements.getByRole('button', { name: 'Add Finished a course' }).click();
  await expect(achievements.getByRole('button', { name: 'Add Finished a course' })).toHaveCount(0);
  await expect.poll(async () => (await saved()).achievements.map((a: { title: string }) => a.title)).toEqual(['Finished a course']);
  await closeAll(page);

  const enemies = await openRoster(page, 'enemy', isMobile);
  await addToRoster(page, enemies, 'enemy', isMobile, { name: 'Fog', pick: 1 });
  await expect.poll(async () => (await saved()).enemies.length).toBe(1);
  if (await page.getByRole('dialog', { name: 'enemy details' }).count() === 0) await openCard(page, enemies, 'Fog', 'enemy', isMobile);
  const minions = page.getByRole('region', { name: 'Minions' });
  await minions.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('minions.png') });
  await minions.getByRole('button', { name: 'Add Putting it off' }).click();
  await expect(minions.getByRole('group', { name: 'Examples to add' })).toHaveCount(0);
  await expect.poll(async () => (await saved()).enemies[0].minions.map((m: { name: string }) => m.name)).toEqual(['Putting it off']);
});
