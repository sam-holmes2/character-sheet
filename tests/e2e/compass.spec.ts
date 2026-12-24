import { MODE_LOOKS } from '../../src/domain/compassModes';
import { expect, savedSheetJson, test } from './fixtures';

/** Compass on the phone: a tap, what it will change, then the real sheet. Fictional text only. */
test.use({ actionTimeout: 8_000 });
test.beforeEach(({ isMobile }) => { test.skip(!isMobile, 'phone only'); });

type Page = Parameters<typeof savedSheetJson>[0];
const open = async (page: Page, mood: string) => {
  await page.goto('/');
  await page.locator('.csm-bar [data-tab=compass]').click();
  const compass = page.getByRole('dialog', { name: 'Compass' });
  await compass.getByRole('button', { name: mood }).click();
  return compass;
};
/** Goes to the point where something is about to change, whichever questions come up. */
async function toResult(compass: Awaited<ReturnType<typeof open>>) {
  const result = compass.getByRole('region', { name: 'Your answer' });
  for (let i = 0; i < 8 && !(await result.isVisible()); i += 1) {
    const choice = compass.getByRole('group', { name: 'Answers' }).getByRole('button').first();
    // The sidekick is named and added on one screen, and has a test of its own.
    if ((await compass.getByRole('heading').first().innerText()).startsWith('Who comes along')) await compass.getByRole('button', { name: 'Skip' }).click();
    else if (await choice.isVisible()) await choice.click();
    else {
      await compass.getByRole('textbox').fill('Biscuit');
      await compass.getByRole('button', { name: 'OK', exact: true }).click();
    }
    await compass.page().waitForTimeout(50);
  }
  await expect(result).toBeVisible();
  return result;
}

for (const mood of [MODE_LOOKS.water.name, MODE_LOOKS.earth.name]) {
  test(`${mood}: nothing changes until they say so, and Undo puts it back`, async ({ page }) => {
    const compass = await open(page, mood);
    const before = await savedSheetJson(page);
    const result = await toResult(compass);
    expect(await savedSheetJson(page), 'only shown so far').toBe(before);
    await expect(result.getByRole('listitem').first()).not.toBeEmpty();
    await result.getByRole('button').first().click();
    await expect.poll(() => savedSheetJson(page)).not.toBe(before);
    await compass.getByRole('button', { name: 'Undo' }).click();
    const content = (json: string) => { const { skills, allies, enemies, inventory, quests, achievements, story } = JSON.parse(json); return { skills, allies, enemies, inventory, quests, achievements, story }; };
    await expect.poll(async () => content(await savedSheetJson(page))).toEqual(content(before));
  });
}

test('skipping every question ends kindly and changes nothing, and Escape goes back to the same tab', async ({ page }) => {
  await page.goto('/');
  await page.locator('.csm-bar [data-tab=skills]').click();
  await page.locator('.csm-bar [data-tab=compass]').click();
  const compass = page.getByRole('dialog', { name: 'Compass' });
  await compass.getByRole('button', { name: MODE_LOOKS.fire.name }).click();
  const before = await savedSheetJson(page);
  const skip = compass.getByRole('button', { name: 'Skip' });
  while (await skip.isVisible()) await skip.click();
  await expect(compass.getByRole('heading', { name: /Nothing changed/ })).toBeVisible();
  expect(await savedSheetJson(page)).toBe(before);
  await page.keyboard.press('Escape');
  await expect(compass).toHaveCount(0);
  await expect(page.locator('.csm-bar [data-tab=skills]')).toHaveAttribute('aria-current', 'page');
});

test('words that sound like danger stop the game and show real help', async ({ page }) => {
  const compass = await open(page, MODE_LOOKS.air.name);
  const box = compass.getByRole('textbox');
  const skip = compass.getByRole('button', { name: 'Skip' });
  for (let i = 0; i < 6 && !(await box.isVisible()); i += 1) {
    const mine = compass.getByRole('button', { name: 'In my own words' });
    if (await mine.isVisible()) await mine.click();
    else await skip.click();
  }
  // Only five of Air's thirteen take no typed words, so a round without one is all but impossible.
  await expect(box).toBeVisible();
  await box.fill('I want to end it all');
  const before = await savedSheetJson(page);
  await compass.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(compass.getByRole('note', { name: 'Help right now' })).toBeVisible();
  expect(await savedSheetJson(page)).toBe(before);
});

/** A pretend Google and a pretend key. Nothing here leaves the browser. */
async function withGoogle(page: Page, reply: (body: string) => Promise<{ status?: number; json: unknown }>) {
  const sent: string[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) } });
    sent.push(route.request().url());
    return route.fulfill(await reply(route.request().postData() ?? ''));
  });
  await page.goto('/');
  await page.locator('.csm-bar').waitFor();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('character_sheet_v2');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'made-up-key' }, 'settings');
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }));
  await page.locator('.csm-bar [data-tab=compass]').click();
  const compass = page.getByRole('dialog', { name: 'Compass' });
  await compass.getByRole('checkbox', { name: 'Ask me questions written about me' }).click();
  return { compass, sent };
}
const says = (text: string) => ({ json: { candidates: [{ content: { parts: [{ text }] } }] } });
const answers = ['Lanterns', 'Kites', 'Maps'].map((label) => ({ label, change: { kind: 'value', name: label } }));
const written = JSON.stringify({ questions: ['water', 'fire', 'earth', 'air'].flatMap((mood) => ['first', 'second', 'third'].map((n) => ({ mood, ask: `The ${n} made-up one?`, answers }))) });

test('questions written about them wait their turn: the built-in ones play meanwhile', async ({ page }) => {
  let release = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  const { compass, sent } = await withGoogle(page, async () => { await slow; return says(written); });
  await expect(compass.getByRole('status')).toHaveText(/Writing some about you/);
  await compass.getByRole('button', { name: MODE_LOOKS.water.name }).click();
  await expect(compass.getByRole('button', { name: 'Skip' })).toBeVisible();
  release();
  await compass.getByRole('button', { name: 'Close Compass' }).click();
  await page.locator('.csm-bar [data-tab=compass]').click();
  await expect(compass.getByRole('status')).toHaveText(/12 written and waiting/);
  await compass.getByRole('button', { name: MODE_LOOKS.fire.name }).click();
  const skip = compass.getByRole('button', { name: 'Skip' });
  const asked: string[] = [];
  while (await skip.isVisible()) { asked.push(await compass.getByRole('heading').first().innerText()); await skip.click(); }
  expect(asked.join()).toContain('made-up one?');
  expect(sent, 'one request, and only to a Lite model').toHaveLength(1);
  expect(sent[0]).toContain('-lite');
});

for (const [name, reply] of [
  ['refused', { json: { promptFeedback: { blockReason: 'SAFETY' } } }],
  ['broken', says('{"questions": [')],
  ['all unusable', says(JSON.stringify({ questions: [{ mood: 'fire', ask: 'Why are you so lonely?', answers }] }))],
  ['down', { status: 500, json: {} }],
] as const) {
  test.describe(name, () => {
    // The browser itself logs the pretend outage. Nothing else is let through.
    test.use({ ignoreConsoleErrors: name === 'down' ? [/Failed to load resource.*status of 500/] : [] });
    test(`a ${name} reply from Google is said plainly and the game still plays`, async ({ page }) => {
      const { compass } = await withGoogle(page, async () => reply);
      await expect(compass.getByRole('status')).not.toHaveText(/Writing some|written and waiting|Sends your sheet/);
      await compass.getByRole('button', { name: MODE_LOOKS.water.name }).click();
      await expect(compass.getByRole('button', { name: 'Skip' })).toBeVisible();
      await expect(compass).not.toContainText('lonely');
    });
  });
}

test('a sidekick can be named there and then, or keep its general name, and renamed later as an ally', async ({ page }) => {
  const compass = await open(page, MODE_LOOKS.water.name);
  const names = async () => (JSON.parse(await savedSheetJson(page)).allies as { name: string }[]).map((a) => a.name);
  // Rounds are dealt by chance, so deal again until the sidekick comes up. Skipped ones rest, so it soon does.
  const heading = compass.getByRole('heading').first();
  const sidekick = 'Who comes along for the adventure?';
  for (let i = 0; i < 40 && (await heading.innerText()) !== sidekick; i += 1) {
    const skip = compass.getByRole('button', { name: 'Skip' });
    if (await skip.isVisible()) await skip.click();
    else await compass.getByRole('button', { name: 'Go again' }).click();
  }
  await expect(heading).toHaveText(sidekick);
  const name = compass.getByLabel('Name your sidekick');
  await compass.getByRole('button', { name: 'Dog' }).click();
  await expect(name).toHaveValue('Dog');
  await compass.getByRole('button', { name: 'Rabbit' }).click();
  await expect(name, 'the general name follows the picture').toHaveValue('Rabbit');
  await name.click();
  await page.keyboard.type('Biscuit');
  await expect(name, 'typing replaces the general name').toHaveValue('Biscuit');
  await compass.getByRole('button', { name: 'Cat' }).click();
  await expect(name, 'a name they typed stays').toHaveValue('Biscuit');
  const before = await names();
  expect(before).not.toContain('Biscuit');
  await compass.getByRole('button', { name: 'Add to Allies' }).click();
  await expect.poll(names).toContain('Biscuit');
  await compass.getByRole('button', { name: 'Close Compass' }).click();
  await page.getByRole('button', { name: /Allies/ }).first().click();
  await page.locator('.cs-ally-card', { hasText: 'Biscuit' }).getByRole('button', { name: /Edit/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Captain Biscuit');
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(names).toContain('Captain Biscuit');
});
