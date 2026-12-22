import { expect, savedSheetJson, test } from './fixtures';

/** CS-172 checks that a first undated quest stays under Now after reload. Fictional data only. */
test.use({ welcomeSeen: false });

type Page = import('@playwright/test').Page;
type Box = { x: number; y: number; width: number; height: number };
type SavedQuest = { title: string; priority: number; dueTime?: string; dueDate?: string };

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function savedQuest(page: Page, title: string): Promise<SavedQuest | undefined> {
  const json = await savedSheetJson(page);
  if (!json) return undefined;
  return (JSON.parse(json) as { quests: SavedQuest[] }).quests.find((q) => q.title === title);
}

async function quickAdd(page: Page, title: string, time?: string) {
  const board = page.getByRole('region', { name: 'Quests' });
  await board.getByRole('button', { name: '+ Add quest' }).click();
  const form = board.getByRole('form', { name: 'Add quest' });
  await form.getByLabel('New quest title').fill(title);
  if (time) await form.getByLabel('Optional due time').fill(time);
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => savedSheetJson(page)).toContain(`"title":"${title}"`);
}

const column = (page: Page, name: 'Now' | 'Later') =>
  page.getByRole('region', { name: 'Quests' }).locator('.cs-quest-col', { has: page.locator('.cs-quest-col-head', { hasText: name }) });

test.describe('Undated quest under Now (CS-172)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'desktop quest board and notice rail');
  });

  test('Undated quest under Now: a visitor adds one, reloads and still finds it there', async ({ page }) => {
    // Long journey (three adds, an edit and a reload): triple the timeout so load cannot cut it off.
    test.slow();
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"name":"Adventurer"');

    // A first undated quest saves as P1 and lists under Now.
    await quickAdd(page, 'Water the ferns');
    expect((await savedQuest(page, 'Water the ferns'))?.priority).toBe(1);
    await expect(column(page, 'Now')).toContainText('Water the ferns');

    // A prior undated Someday item (moved to P3 by hand) stays off Now and Later when later quests arrive.
    await page.getByRole('button', { name: 'Water the ferns', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'quest details' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Schedule & priority', exact: true }).click();
    const schedule = page.getByRole('dialog', { name: 'Schedule & priority' });
    await schedule.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('3');
    await page.keyboard.press('Escape');
    await expect(schedule).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Save Quest Changes' }).click();
    await expect(drawer).toHaveCount(0);
    await expect.poll(async () => (await savedQuest(page, 'Water the ferns'))?.priority).toBe(3);

    await quickAdd(page, 'Feed the cat');
    expect((await savedQuest(page, 'Feed the cat'))?.priority).toBe(1);

    // The toast stays up while the add box reopens, sits clear of it, and the box still takes a timed quest.
    const rail = page.locator('.cs-notice-rail');
    await expect(rail).toContainText('Added quest "Feed the cat"');
    const board = page.getByRole('region', { name: 'Quests' });
    await board.getByRole('button', { name: '+ Add quest' }).click();
    const form = board.getByRole('form', { name: 'Add quest' });
    await expect(form).toBeVisible();
    await expect(rail).toBeVisible();
    for (const field of [form.getByLabel('New quest title'), form.getByLabel('Optional due time'), form.getByRole('button', { name: 'Add', exact: true })]) {
      expect(overlaps((await field.boundingBox())!, (await rail.boundingBox())!)).toBe(false);
    }
    await form.getByLabel('New quest title').fill('Call the vet');
    await form.getByLabel('Optional due time').fill('18:00');
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('"title":"Call the vet"');
    // Adding a time keeps the existing P2 default.
    const vet = await savedQuest(page, 'Call the vet');
    expect(vet?.priority).toBe(2);
    expect(vet?.dueTime).toBe('18:00');

    await page.reload({ waitUntil: 'load' });
    const now = column(page, 'Now');
    await expect(now).toContainText('Feed the cat');
    await expect(now.locator('.cs-quest-col-head span')).not.toHaveText('0');
    await expect(now).not.toContainText('Water the ferns');
    await expect(column(page, 'Later')).not.toContainText('Water the ferns');
    expect((await savedQuest(page, 'Water the ferns'))?.priority).toBe(3);
    expect((await savedQuest(page, 'Feed the cat'))?.dueDate).toBeUndefined();
  });
});
