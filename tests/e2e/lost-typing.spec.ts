import type { Page } from '@playwright/test';
import { expect, savedSheetJson, test } from './fixtures';
import { closeAll, openSection, startBlank } from './sections';

/** Words typed and not saved yet are still there after a slip: closing by accident, a reload, the bin. */
const put = (page: Page, value: object) => page.evaluate((settings) => new Promise<void>((resolve, reject) => {
  const open = indexedDB.open('character_sheet_v2');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(settings, 'settings');
    tx.oncomplete = () => { open.result.close(); resolve(); };
    tx.onerror = () => reject(tx.error);
  };
}), value);
const openChat = async (page: Page) => {
  await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
  return page.getByRole('dialog', { name: 'Chat' });
};

test.describe('as someone new', () => {
test.use({ welcomeSeen: false });
test('lost-typing: a half-written Chat message is there after closing Chat and after a reload, and gone once sent', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'this Chat is on the phone');
  page.setDefaultTimeout(8_000);
  await page.route('https://generativelanguage.googleapis.com/**', (route) => route.request().method() === 'GET'
    ? route.fulfill({ json: { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] } })
    : route.fulfill({ json: { candidates: [{ content: { parts: [{ text: '{"reply":"Good to meet you."}' }] } }] } }));
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await put(page, { provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'pretend-key' });
  await page.goto('/', { waitUntil: 'load' });
  let chat = await openChat(page);
  await chat.getByRole('button', { name: 'You choose', exact: true }).click();
  await expect(chat).toContainText('Good to meet you.');
  const box = () => chat.getByLabel('Chat message');
  await box().fill('So about the shed');
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  chat = await openChat(page);
  await expect(box()).toHaveValue('So about the shed');
  await page.reload({ waitUntil: 'load' });
  chat = await openChat(page);
  await expect(box()).toHaveValue('So about the shed');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.locator('.cs-journal-msg.is-user', { hasText: 'So about the shed' })).toHaveCount(1);
  await expect(box()).toHaveValue('');
  await page.reload({ waitUntil: 'load' });
  chat = await openChat(page);
  await expect(box()).toHaveValue('');
});
test('two presses of Send in the same moment send one message', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'this Chat is on the phone');
  page.setDefaultTimeout(8_000);
  let asked = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] } });
    asked += 1;
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: '{"reply":"Good to meet you."}' }] } }] } });
  });
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await put(page, { provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'pretend-key' });
  await page.goto('/', { waitUntil: 'load' });
  const chat = await openChat(page);
  await chat.getByRole('button', { name: 'You choose', exact: true }).click();
  await expect(chat).toContainText('Good to meet you.');
  asked = 0;
  await chat.getByLabel('Chat message').fill('So about the shed');
  await chat.getByRole('button', { name: 'Send' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(3);
  await expect(chat.locator('.cs-journal-msg.is-user', { hasText: 'So about the shed' })).toHaveCount(1);
  expect(asked).toBe(1);
});
test('lost-typing: Forget can be undone, and a coaching note typed just before closing is kept', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'this Chat is on the phone');
  page.setDefaultTimeout(8_000);
  await page.route('https://generativelanguage.googleapis.com/**', (route) => route.request().method() === 'GET'
    ? route.fulfill({ json: { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] } })
    : route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: 'Good to know.', remember: [{ kind: 'about', text: 'Loves sea swimming' }] }) }] } }] } }));
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await put(page, { provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'pretend-key' });
  await page.goto('/', { waitUntil: 'load' });
  let chat = await openChat(page);
  await chat.getByRole('button', { name: 'You choose', exact: true }).click();
  await expect(chat).toContainText('Good to know.');
  await chat.getByLabel('Chat message').fill('I love sea swimming');
  await chat.getByRole('button', { name: 'Send' }).click();
  await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(3);
  await chat.getByRole('button', { name: 'Settings', exact: true }).click();
  const known = chat.getByLabel('Something I know');
  const count = await known.count();
  expect(count).toBeGreaterThan(0);
  const was = await known.first().inputValue();
  await chat.getByRole('button', { name: 'Forget', exact: true }).first().click();
  await expect(known).toHaveCount(count - 1);
  await chat.getByRole('status').filter({ hasText: 'Forgotten' }).getByRole('button', { name: 'Undo' }).click();
  await expect(known).toHaveCount(count);
  await expect(known.first()).toHaveValue(was);
  await chat.getByLabel('How to coach you').fill('Start with what went well');
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  chat = await openChat(page);
  await chat.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(chat.getByLabel('How to coach you')).toHaveValue('Start with what went well');
});
});

test('lost-typing: a new Ally and a new piece of gear closed half written come back, and Cancel throws them away', async ({ page, isMobile }) => {
  test.setTimeout(60_000);
  await page.goto('/', { waitUntil: 'load' });
  await expect.poll(() => savedSheetJson(page)).toContain('"allies"');
  const list = await openSection(page, 'Allies', isMobile);
  const add = page.getByRole('dialog', { name: 'Add Ally', exact: true });
  const opened = () => list.getByRole('button', { name: '+ Add Ally' }).click();
  await opened();
  await add.getByLabel('Name').fill('Odell');
  await add.getByLabel('Description').fill('Fixes bikes, tells long stories');
  await page.keyboard.press('Escape');
  await expect(add).toHaveCount(0);
  await opened();
  await expect(add.getByLabel('Name')).toHaveValue('Odell');
  await expect(add.getByLabel('Description')).toHaveValue('Fixes bikes, tells long stories');
  await add.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await opened();
  await expect(add.getByLabel('Name')).toHaveValue('');
  await add.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await closeAll(page);

  const gear = await openSection(page, 'Inventory', isMobile);
  const addGear = page.getByRole('dialog', { name: /^Add Inventory Item|^Add (Weapon|Armor)/ });
  await gear.getByRole('button', { name: /^\+ Add (Weapon|Armor)/ }).first().click();
  await addGear.getByRole('button', { name: 'Custom item' }).click();
  await addGear.getByLabel('Name').fill('Patience, borrowed');
  await page.keyboard.press('Escape');
  await expect(addGear).toHaveCount(0);
  await gear.getByRole('button', { name: /^\+ Add (Weapon|Armor)/ }).first().click();
  await expect(addGear.getByLabel('Name')).toHaveValue('Patience, borrowed');
});

test('lost-typing: Chat opened from an Inbox line leaves a half-written message where it was', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the Inbox opens Chat on the computer');
  await page.goto('/', { waitUntil: 'load' });
  const chat = await openChat(page);
  const box = chat.locator('.cs-journal-input textarea');
  await box.fill('Half a thought about rent');
  await page.keyboard.press('Escape');
  await page.reload({ waitUntil: 'load' });
  await openChat(page);
  await expect(box).toHaveValue('Half a thought about rent');
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  const line = page.getByPlaceholder(/^Brain dump freely/);
  await line.fill('Look at bus times');
  await page.locator('.cs-link-action.is-gold', { hasText: 'Chat' }).first().click();
  await expect(box).toHaveValue(/Look at bus times/);
  // Both are there: the Inbox line in its own chat, the half-written message in the one it was in.
  await chat.getByRole('tab').first().click();
  await expect(box).toHaveValue('Half a thought about rent');
});

test('lost-typing: words typed in a Quest just before it goes to the bin come back with it', async ({ page, isMobile }) => {
  test.setTimeout(60_000);
  await page.goto('/', { waitUntil: 'load' });
  await expect.poll(() => savedSheetJson(page)).toContain('"quests"');
  if (isMobile) await page.locator('.csm-bar [data-tab="quests"]').click();
  await (isMobile ? page.getByRole('button', { name: 'Open Read', exact: true }) : page.locator('.cs-quest-title-btn:visible').first()).click();
  const drawer = page.getByRole('dialog', { name: 'quest details' });
  const title = drawer.getByLabel('Title');
  const edit = drawer.getByRole('button', { name: /^Edit/ }).first();
  if (!(await title.isVisible())) await edit.click();
  await title.fill('Fix the shed door, blue hinge');
  await drawer.getByRole('button', { name: 'Move to bin' }).click();
  await expect(drawer).toHaveCount(0);
  await expect.poll(async () => JSON.parse(await savedSheetJson(page)).questBin?.map((b: { quest: { title: string } }) => b.quest.title)).toEqual(['Fix the shed door, blue hinge']);
});
