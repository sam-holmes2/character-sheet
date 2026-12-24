import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';
import { startBlank } from './sections';

test.use({ welcomeSeen: false });

/** CS-164: something on the sheet is changed by asking, only once tapped, and Undo puts it back. A pretend Google and a pretend key. */
test('phone chat changes a Quest and a setting on a tap, and Undo puts them back', async ({ page, isMobile }, info) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(8_000);
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) } });
    const { contents = [] } = route.request().postDataJSON() as { contents?: { parts: { text?: string }[] }[] };
    const said = contents.at(-1)?.parts.map((p) => p.text ?? '').join(' ') ?? '';
    const changes = /drop it/.test(said) ? [{ kind: 'remove', name: 'Ring the bank' }] : /matters less/.test(said) ? [{ kind: 'change', name: 'Ring the bank', priority: 4 }] : /urgent/.test(said) ? [{ kind: 'change', name: 'Ring the bank', priority: 1, repeat: 'every 2 weeks' }, { kind: 'step', name: 'Ring the bank', title: 'Find the card' }]
      : /castle/.test(said) ? [{ kind: 'setting', name: 'background', to: 'castle' }]
      : /add a quest/.test(said) ? [{ kind: 'quest', title: 'Ring the bank' }] : [];
    const answer = { reply: 'Here it is.', asks: 'change', options: [], remember: [], style: '', interviewDone: false, changes };
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } });
  });
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await page.evaluate(() => new Promise<void>((done, fail) => {
    const open = indexedDB.open('character_sheet_v2', 1);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'made-up-key' }, 'settings');
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  }));
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
  const chat = page.getByRole('dialog', { name: 'Chat' });
  // A new chat asks how it should talk first.
  await chat.getByRole('button', { name: 'You choose', exact: true }).click();
  await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(2);
  const say = async (text: string) => {
    const before = await chat.locator('.cs-sheet-chat-offer').count();
    await chat.locator('form textarea').fill(text);
    await chat.locator('form textarea').press('Enter');
    await expect(chat.locator('.cs-sheet-chat-offer')).toHaveCount(before + 1);
    // By its place, so it is still this card once there are newer ones.
    return chat.locator('.cs-sheet-chat-offer').nth(before);
  };

  await (await say('add a quest to ring the bank')).getByRole('button', { name: 'Tap to add' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('Ring the bank');

  const card = await say('ring the bank is urgent now, make it every 2 weeks');
  await expect(card).toContainText('every 2 weeks');
  await expect(card).toContainText('new step “Find the card”');
  await expect(card).toContainText('Not changed yet');
  expect(await savedSheetJson(page)).not.toContain('Find the card');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('change-card.png') });
  await card.getByRole('button', { name: 'Tap to change' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('Find the card');
  await page.screenshot({ path: info.outputPath('changed.png') });
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => savedSheetJson(page)).not.toContain('Find the card');

  const castle = await say('change the background to the castle one');
  await expect(castle).toContainText('Background: castle');
  await castle.getByRole('button', { name: 'Tap to change' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"backdropTheme":"castle"');
  await expectHealthyLayout(page);

  // The Quest goes by the first card, so a typed yes to the second changes nothing, and it says so for longer than the reply takes.
  const gone = await say('drop it, the bank quest');
  await say('the bank matters less');
  await gone.getByRole('button', { name: /^Tap to/ }).click();
  await expect.poll(async () => (JSON.parse((await savedSheetJson(page)) || '{}') as { quests: { title: string }[] }).quests.some((q) => q.title === 'Ring the bank')).toBe(false);
  const replies = await chat.locator('.cs-journal-msg.is-ai').count();
  await chat.locator('form textarea').fill('yes');
  await chat.locator('form textarea').press('Enter');
  await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(replies + 1);
  await expect(chat.getByText('That did not change anything.')).toBeVisible();
});
