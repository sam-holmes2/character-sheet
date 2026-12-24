import { expect, test, savedSheetJson } from './fixtures';

/** CS-5 on the phone: words typed and not yet saved survive the ordinary ways of leaving a screen. */
test.describe('Typed words are kept', () => {
  test.beforeEach(({ isMobile }) => test.skip(!isMobile, 'The phone tabs and bottom sheets exist only on the phone'));

  test('a Check-in note survives switching tab, and an emptied note stays empty', async ({ page }) => {
    await page.goto('/');
    const note = page.getByLabel('Check-in note');
    const quests = page.locator('.csm-bar [data-tab=quests]');
    const home = page.locator('.csm-bar [data-tab=sheet]');
    await page.locator('.csf-checkin').click();
    await note.fill('Walked by the river');
    await quests.click();
    await expect.poll(() => savedSheetJson(page)).toContain('Walked by the river');
    await home.click();
    await page.locator('.csf-checkin').click();
    await expect(note).toHaveValue('Walked by the river');
    await note.fill('');
    await quests.click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('Walked by the river');
    await home.click();
    await page.locator('.csf-checkin').click();
    await expect(note).toHaveValue('');
    const sheet = JSON.parse(await savedSheetJson(page));
    const today = sheet.checkInHistory.at(-1).date;
    expect(sheet.xpLog.filter((r: { date: string; sourceType: string }) => r.date === today && r.sourceType === 'checkin')).toHaveLength(1);
  });

  test('a new quest closed by accident comes back, and is forgotten once added', async ({ page }) => {
    await page.goto('/');
    await page.locator('.csm-bar [data-tab=quests]').click();
    const add = page.getByRole('button', { name: 'Add a quest' });
    const name = page.getByLabel('Quest name');
    await add.click();
    await name.fill('Repot the fern');
    await page.keyboard.press('Escape');
    await expect(name).toBeHidden();
    await add.click();
    await expect(name).toHaveValue('Repot the fern');
    await page.getByRole('button', { name: 'Add quest', exact: true }).click();
    await add.click();
    await expect(name).toHaveValue('');
  });

  test('a step typed without Enter is saved with its quest, once', async ({ page }) => {
    await page.goto('/');
    await page.locator('.csm-bar [data-tab=quests]').click();
    await page.locator('.csm-quest-open').first().click();
    const editor = page.getByRole('dialog', { name: 'quest details' });
    await editor.getByLabel('New step').fill('Buy compost');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect.poll(async () => (await savedSheetJson(page)).split('Buy compost').length - 1).toBe(1);
  });

  test('Main Quest words being typed survive the saved Main Quest changing underneath', async ({ page }) => {
    await page.goto('/');
    const open = () => page.locator('.csf-main').click();
    const editor = page.getByRole('dialog', { name: 'main details' });
    await open();
    const oldTitle = await editor.getByLabel('Title').inputValue();
    await editor.getByLabel('Title').fill('Learn to sail');
    await editor.getByRole('button', { name: 'Save Main Quest' }).click();
    // Undo from the message changes the saved Main Quest while its page is open, as a sync does.
    await open();
    await editor.getByLabel('Next Step').fill('Ring the harbour');
    await page.locator('.csm-toast').getByRole('button', { name: 'Undo' }).click();
    await expect(editor.getByLabel('Title'), 'an untouched box follows the saved sheet').toHaveValue(oldTitle);
    await expect(editor.getByLabel('Next Step'), 'typed words stay').toHaveValue('Ring the harbour');
    await editor.getByRole('button', { name: 'Save Main Quest' }).click();
    await expect.poll(async () => JSON.parse(await savedSheetJson(page)).mainQuest).toMatchObject({ title: oldTitle, nextStep: 'Ring the harbour' });
  });

  test('a new story event comes back after Story is closed', async ({ page }) => {
    await page.goto('/');
    const story = page.locator('[data-tile=story]');
    const close = page.getByRole('button', { name: 'Close', exact: true });
    await story.click();
    await page.getByRole('button', { name: '+ Event' }).click();
    await page.getByLabel('Event', { exact: true }).fill('Moved to the coast');
    await close.last().click(); // the event's own page, then Story
    await close.first().click();
    await expect(page.getByRole('button', { name: '+ Event' })).toBeHidden();
    await story.click();
    await page.getByRole('button', { name: '+ Event' }).click();
    await expect(page.getByLabel('Event', { exact: true })).toHaveValue('Moved to the coast');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Moved to the coast');
    await page.getByRole('button', { name: '+ Event' }).click();
    await expect(page.getByLabel('Event', { exact: true })).toHaveValue('');
  });

  test('a new journal entry and an edit to an old one come back after Story is closed', async ({ page }) => {
    await page.goto('/');
    const openEntries = async () => {
      await page.locator('[data-tile=story]').click();
      await page.getByRole('button', { name: 'Journal', exact: true }).click();
      await page.getByRole('tab', { name: 'Entries', exact: true }).click();
    };
    const closeStory = () => page.getByRole('button', { name: 'Close', exact: true }).first().click();
    const words = page.getByPlaceholder('What happened, or what are you thinking?');
    await openEntries();
    await page.getByRole('button', { name: '+ Record' }).click();
    await words.fill('Found a quiet beach');
    await closeStory();
    await openEntries();
    await page.getByRole('button', { name: '+ Record' }).click();
    await expect(words).toHaveValue('Found a quiet beach');
    await page.getByRole('button', { name: 'Save Entry' }).click();
    const row = page.getByTestId('journal-entry').filter({ hasText: 'Found a quiet beach' });
    await row.getByTestId('journal-edit').click();
    await page.getByTestId('journal-edit-text').fill('Found a quiet beach at dawn');
    await closeStory();
    await openEntries();
    await expect(page.getByTestId('journal-edit-text')).toHaveValue('Found a quiet beach at dawn');
    await page.getByTestId('journal-edit-save').click();
    await expect.poll(() => savedSheetJson(page)).toContain('Found a quiet beach at dawn');
  });
});
