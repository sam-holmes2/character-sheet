import { expect, savedSheetJson, test } from './fixtures';
import { addToRoster, openCard, openRoster, startBlank } from './sections';

/**
 * CS-233: a Skill's mastery fine-tune opens as a pop-out from its editor, not a native details.
 * Tier, percent preview, commit and Undo still work, Escape returns focus without closing the editor,
 * and an Enemy keeps its own rank slider. Fictional data only, one desktop and one phone journey.
 */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;
type SavedRow = { id: string; name: string; playerText?: { name?: string } };
type Saved = { skills: (SavedRow & { mastery: number })[]; enemies: (SavedRow & { rank: number })[] };

async function startOwnSheet(page: Page) {
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');
}

async function saved(page: Page): Promise<Saved> {
  return JSON.parse(await savedSheetJson(page)) as Saved;
}

async function undoOnce(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ControlOrMeta+z');
}

test.describe('Mastery pop-out (CS-233)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!['desktop-chromium', 'mobile-chromium'].includes(testInfo.project.name), 'one desktop and one phone journey');
  });

  test('mastery-popout: a visitor fine-tunes a Skill in a pop-out, previews and commits it, and Escape returns focus to the editor', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const skills = await openRoster(page, 'skill', phone);
    await addToRoster(page, skills, 'skill', phone, { name: 'Lantern Craft' });
    await expect.poll(() => savedSheetJson(page)).toContain('Lantern Craft');

    const pop = await openCard(page, skills, 'Lantern Craft', 'skill', phone);
    const fine = pop.getByRole('button', { name: /Fine-tune mastery/ });
    if (phone) {
      // Exact percent stays on the computer; the tier slider sets mastery here.
      await pop.getByRole('slider', { name: 'Skill tier' }).fill('3');
      await expect.poll(async () => (await saved(page)).skills.find((s) => s.name === 'Lantern Craft')!.mastery).toBe(45);
      await expect(fine).toHaveCount(0);
      return;
    }
    await expect(fine).toHaveAttribute('aria-expanded', 'false');
    // No native details anywhere in the tier picker.
    await expect(pop.locator('.cs-tier-picker details')).toHaveCount(0);

    // Keyboard opens: the button takes focus and Enter opens the pop-out, which takes focus itself.
    await fine.focus();
    await page.keyboard.press('Enter');
    const fineDialog = page.getByRole('dialog', { name: 'Lantern Craft mastery' });
    await expect(fineDialog).toBeVisible();
    await expect(fine).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.cs-tier-popout-panel')).toBeFocused();

    // Percent preview: a pointer drag previews the value on the button without saving until release.
    const before = (await saved(page)).skills.find((s) => s.name === 'Lantern Craft')!.mastery;
    const slider = fineDialog.getByRole('slider', { name: 'Skill mastery' });
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 });
    await expect(fine).not.toHaveText(`Fine-tune mastery · ${before}%`);
    expect((await saved(page)).skills.find((s) => s.name === 'Lantern Craft')!.mastery).toBe(before);
    await page.mouse.up();
    const committed = Number(await slider.inputValue());
    expect(committed).toBeGreaterThan(0);
    await expect(fine).toHaveText(`Fine-tune mastery · ${committed}%`);
    await expect
      .poll(async () => (await saved(page)).skills.find((s) => s.name === 'Lantern Craft')!.mastery)
      .toBe(committed);

    // Undo reverts the committed drag.
    await undoOnce(page);
    await expect
      .poll(async () => (await saved(page)).skills.find((s) => s.name === 'Lantern Craft')!.mastery)
      .toBe(before);

    // Escape closes only the pop-out: the parent editor stays open and focus returns to the Fine-tune button.
    await page.keyboard.press('Escape');
    await expect(fineDialog).toHaveCount(0);
    await expect(pop).toBeVisible();
    await expect(fine).toBeFocused();
  });

  test('mastery-popout: an Enemy keeps its own rank and has no mastery pop-out', async ({ page }, testInfo) => {
    test.slow();
    const phone = testInfo.project.name === 'mobile-chromium';
    await startOwnSheet(page);

    const enemies = await openRoster(page, 'enemy', phone);
    await addToRoster(page, enemies, 'enemy', phone, { pick: 'ghost', name: 'Mirror Gremlin' });
    await expect.poll(() => savedSheetJson(page)).toContain('Mirror Gremlin');

    const pop = await openCard(page, enemies, 'Mirror Gremlin', 'enemy', phone);
    await expect(pop.getByRole('button', { name: /Fine-tune mastery/ })).toHaveCount(0);
    await expect(pop.getByRole('slider', { name: 'Skill mastery' })).toHaveCount(0);
    const rank = pop.getByRole('slider', { name: 'Enemy rank' });
    await rank.fill('4');
    await expect
      .poll(async () => (await saved(page)).enemies.find((e) => (e.playerText?.name ?? e.name) === 'Mirror Gremlin')!.rank)
      .toBe(4);
    await expect(pop.locator('.cs-tier-picker details')).toHaveCount(0);
  });
});
