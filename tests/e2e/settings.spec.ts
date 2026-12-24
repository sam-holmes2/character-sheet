import { readFileSync } from 'node:fs';
import { expect, savedSheetJson, test } from './fixtures';

const STEVE = JSON.parse(readFileSync('src/domain/demo/steve.json', 'utf8')).sheet;

/** Settings is one short page; rarer things are one page deeper, and Back or Escape returns to it. */
test('Settings fits one phone screen and keeps every deeper page in reach', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone page');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings and Sheet Data' });
  await expect(settings.getByRole('button', { name: 'Save a backup' })).toBeInViewport({ ratio: 1 });

  await settings.getByRole('button', { name: /^Messages/ }).click();
  await settings.getByLabel('Check-in reminder').selectOption('8');
  await expect.poll(() => savedSheetJson(page)).toContain('"checkInCadenceHours":8');
  await settings.getByRole('button', { name: '‹ Back' }).click();

  const inside: Record<string, string> = {
    'Messages': 'Allow notifications', 'AI key': 'Paste your key', 'Personality': 'What I know about you',
    'Restore': 'Choose a backup or sheet file', 'Start again': 'Start a new blank sheet', 'Advanced': 'Who answers in Chat',
  };
  for (const [row, text] of Object.entries(inside)) {
    await settings.getByRole('button', { name: new RegExp(`^${row}`) }).click();
    await expect(settings.getByText(text)).toBeVisible();
    await settings.getByRole('button', { name: '‹ Back' }).click();
  }
  await settings.getByRole('button', { name: 'Advanced' }).click();
  await page.keyboard.press('Escape');
  await expect(settings.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
});

/** Both ways of starting again ask first, and the sheet they replace can be brought back. */
for (const button of ['Start a new blank sheet', 'Load the Steve example']) {
  test(`${button} asks first and keeps a copy of the old sheet`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone page');
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings and Sheet Data' });
    await settings.getByRole('button', { name: /^Restore/ }).click();
    const mine = { ...STEVE, name: 'Fennel' };
    page.once('dialog', (d) => d.accept());
    await settings.locator('input[type="file"]').setInputFiles({ name: 'fennel.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mine)) });
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Fennel"');

    await page.getByRole('button', { name: 'Settings' }).click();
    await settings.getByRole('button', { name: /^Start again/ }).click();
    page.once('dialog', (d) => d.dismiss());
    await settings.getByRole('button', { name: button }).click();
    expect(await savedSheetJson(page)).toContain('"name":"Fennel"');
    page.once('dialog', (d) => d.accept());
    await settings.getByRole('button', { name: button }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('"name":"Fennel"');

    await page.reload();
    await page.getByRole('button', { name: 'Settings' }).click();
    await settings.getByRole('button', { name: /^Restore/ }).click();
    await expect(settings).toContainText('Fennel');
  });
}

/** A control that changes nothing has no place here. Each one is moved, and what it moves is looked at. */
test('every setting changes something you can see', async ({ page, isMobile }) => {
  await page.goto('/');
  const open = async (to?: string) => {
    await page.getByRole('button', { name: 'Settings' }).first().click();
    if (to) await page.getByRole('button', { name: new RegExp(`^${to}`) }).click();
  };
  const settings = page.getByRole('dialog', { name: 'Settings and Sheet Data' });
  const close = () => settings.getByRole('button', { name: 'Close' }).click();
  const html = page.locator('html');

  await open();
  await settings.getByLabel('Sounds').uncheck();
  await close();
  await open();
  await expect(settings.getByLabel('Sounds')).not.toBeChecked();
  await settings.getByLabel('Sounds').check();
  if (isMobile) {
    await settings.getByLabel('Sheet look').selectOption('parchment');
    await expect(html).toHaveAttribute('data-folio-look', 'parchment');
  } else {
    await settings.getByLabel('Backdrop Atmosphere').selectOption('castle');
    await expect(html).toHaveAttribute('data-cs-backdrop', 'castle');
  }

  await settings.getByRole('button', { name: /^Advanced/ }).click();
  await settings.getByLabel('Chat Backend').selectOption('byo-gemini');
  await expect(settings.getByRole('button', { name: /^AI key/ })).toBeVisible();
  await settings.getByLabel('Chat Backend').selectOption('local-llm');
  await expect(settings.getByLabel('Local LLM Model')).toBeVisible();
  await settings.getByLabel('Chat Backend').selectOption('offline-triage');
  await expect(settings.getByLabel('Local LLM Model')).toHaveCount(0);

  await settings.getByLabel('Sort the Inbox automatically').selectOption('1h');
  await settings.getByRole('button', { name: /^Everything you logged/ }).click();
  await expect(settings.getByRole('heading', { name: 'Everything you logged' })).toBeVisible();
  await settings.getByRole('button', { name: '‹ Back' }).click();
  await settings.getByRole('button', { name: /^Advanced/ }).click();
  // Those for the other kind of screen are not offered.
  for (const name of ['Section tabs', 'Work day ends', 'Show the clock and calendar countdowns', 'Show my character’s title']) {
    await expect(settings.getByLabel(name)).toHaveCount(isMobile ? 0 : 1);
  }
  await expect(settings.getByLabel(isMobile ? 'Backdrop Atmosphere' : 'Sheet look')).toHaveCount(0);

  if (!isMobile) {
    const header = page.locator('.cs-hud-header');
    const look = async (change: () => Promise<unknown>) => {
      const was = await header.innerText();
      await change();
      await expect.poll(() => header.innerText()).not.toBe(was);
    };
    await look(() => settings.getByLabel('Show my character’s title').click());
    await look(() => settings.getByLabel('Show the clock and calendar countdowns').click());
    await settings.getByLabel('Work day ends').fill('16:00');
    await expect.poll(async () => JSON.parse(await savedSheetJson(page)).headerConfig.workdayEnd).toBe('16:00');
    const shown = () => page.locator('.cs-app section:visible').count();
    const all = await shown();
    await settings.getByLabel('Section tabs').selectOption('pages');
    await expect.poll(shown).toBeLessThan(all);
  }
  await page.reload();
  await open('Advanced');
  await expect(settings.getByLabel('Sort the Inbox automatically')).toHaveValue('1h');
});
