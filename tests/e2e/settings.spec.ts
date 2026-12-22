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
