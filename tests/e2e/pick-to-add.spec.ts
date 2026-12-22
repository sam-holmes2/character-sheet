import { expect, savedSheetJson, test } from './fixtures';

/** The phone's Skills and Enemies tabs add by picture, or from scratch with a name. Fictional text only. */
test.use({ actionTimeout: 8_000 });
test.beforeEach(({ isMobile }) => { test.skip(!isMobile, 'phone tabs only'); });

const PICKS = [
  { tab: 'skills', open: '+ Add a skill', dialog: 'Add a skill', submit: 'Add skill', field: 'Skill name', list: 'skills', tile: /^Guardian/, artField: 'classArtKey', art: 'guardian' },
  { tab: 'enemies', open: '+ Add an enemy', dialog: 'Add an enemy', submit: 'Add enemy', field: 'Enemy name', list: 'enemies', tile: /^Ghost/, artField: 'creatureKey', art: 'ghost' },
] as const;

for (const pick of PICKS) {
  test(`${pick.dialog}: choose a picture or make your own, and Undo`, async ({ page }) => {
    await page.goto('/');
    await page.locator(`.csm-bar [data-tab="${pick.tab}"]`).click();
    const opener = page.getByRole('button', { name: pick.open });
    const dialog = page.getByRole('dialog', { name: pick.dialog });
    type Row = { name: string; playerText?: { name?: string }; classArtKey?: string; creatureKey?: string };
    const named = async (name: string) => (JSON.parse(await savedSheetJson(page))[pick.list] as Row[]).find((r) => (r.playerText?.name ?? r.name) === name);

    await opener.click();
    const submit = dialog.getByRole('button', { name: pick.submit, exact: true });
    await expect(submit).toBeDisabled();
    await expect(submit).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    await opener.click();
    await dialog.getByRole('button', { name: pick.tile }).click();
    await dialog.getByLabel(pick.field).fill('Practice picture');
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await named('Practice picture'))?.[pick.artField]).toBe(pick.art);
    await page.locator('.csm-toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => await named('Practice picture')).toBeUndefined();

    await opener.click();
    await dialog.getByLabel(pick.field).fill('Practice own');
    await submit.click();
    await expect.poll(async () => await named('Practice own')).toBeDefined();
  });
}
