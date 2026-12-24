import { expect, test, savedSheetJson } from './fixtures';

/** Every change on the phone says what happened and offers Undo, not only ticking and adding from a tab. */
test.describe('Phone Undo', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'On a computer Undo lives in the dock'));

  test('completing a quest from its own page can be undone', async ({ page }) => {
    await page.goto('/');
    await page.locator('.csm-bar [data-tab=quests]').click();
    const before = JSON.parse(await savedSheetJson(page)).quests;
    await page.locator('.csm-quest-open').first().click();
    await page.getByRole('dialog', { name: 'quest details' }).getByRole('button', { name: /^Complete / }).click();
    const toast = page.locator('.csm-toast');
    await expect(toast).toBeVisible();
    await expect.poll(async () => JSON.parse(await savedSheetJson(page)).quests).not.toEqual(before);
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => JSON.parse(await savedSheetJson(page)).quests).toEqual(before);
    await expect(toast).toContainText('Undid last change');
    await expect(toast.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  });

  test('striking an enemy offers Undo while its page is still open', async ({ page }) => {
    await page.goto('/');
    await page.locator('.csm-bar [data-tab=enemies]').click();
    await page.locator('.csm-card').first().click();
    const enemy = page.getByRole('dialog', { name: 'enemy details' });
    const hp = enemy.getByText(/^HP: /);
    const before = await hp.innerText();
    await enemy.getByRole('button', { name: 'Strike -10 HP' }).click();
    await expect(hp).not.toHaveText(before);
    await page.locator('.csm-toast').getByRole('button', { name: 'Undo' }).click();
    await expect(hp).toHaveText(before);
    await expect(enemy, 'Undo leaves the page open').toBeVisible();
  });

  test('the message shows all its words and leaves the Check-in button clear', async ({ page }) => {
    await page.goto('/');
    await page.locator('.csf-main').click();
    const editor = page.getByRole('dialog', { name: 'main details' });
    await editor.getByLabel('Title').fill('Learn to sail');
    await editor.getByRole('button', { name: 'Save Main Quest' }).click();
    const toast = page.locator('.csm-toast');
    await expect(toast).toBeVisible();
    const words = toast.locator('span');
    // A long one, as when a restore could not bring everything back.
    await words.evaluate((el) => { el.textContent = 'Your sheet is back, but some chats or settings are not. Keep the backup, free up some space on this device and restore it again.'; });
    expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    const [message, button] = [await toast.boundingBox(), await page.locator('.csf-checkin').boundingBox()];
    expect(message!.y + message!.height).toBeLessThanOrEqual(button!.y);
  });

  for (const [kind, extra] of [['a sheet file', false], ['a full backup', true]] as const) {
    test(`replacing the whole sheet from ${kind} says so and leaves a way back`, async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('.csf-main')).toBeVisible();
      const before = JSON.parse(await savedSheetJson(page));
      const moss = { ...before, name: 'Moss', allies: [] };
      const file = extra ? { kind: 'character-sheet-backup', version: 1, sheet: moss, records: { companion: { style: 'Kind friend', facts: [], interview: 'done' } } } : moss;
      await page.locator('.csm-settings').click();
      const settings = page.getByRole('dialog', { name: 'Settings and Sheet Data' });
      await settings.getByRole('button', { name: /^Restore/ }).click();
      page.on('dialog', (d) => d.accept());
      await settings.locator('input[type="file"]').setInputFiles({ name: 'moss.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
      const toast = page.locator('.csm-toast');
      // A full backup restarts the app first.
      await expect(toast).toContainText('Moss', { timeout: 20_000 });
      if (extra) {
        // The app restarts to bring the chats back, so the way back is the copy it kept.
        await expect(toast).toContainText('Settings, Restore');
        await page.locator('.csm-settings').click();
        await settings.getByRole('button', { name: /^Restore/ }).click();
        await settings.getByRole('button', { name: /^Go back to/ }).first().click();
      } else {
        await toast.getByRole('button', { name: 'Undo' }).click();
      }
      await expect.poll(async () => { const s = JSON.parse(await savedSheetJson(page)); return [s.name, s.allies.length]; }).toEqual([before.name, before.allies.length]);
    });
  }
});
