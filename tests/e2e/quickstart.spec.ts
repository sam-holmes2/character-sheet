import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';

/** CS-164: name a blank sheet, survive a restart mid-quickstart, paste a fictional sheet, Undo. */
const REPLY = 'Done! ' + JSON.stringify({
  name: 'Bramble', level: 1, xp: 0, xpToNext: 100,
  mainQuest: { title: 'Grow a tiny balcony garden', nextStep: 'Buy mint' },
  skills: [{ id: 'skill-1', name: 'Celebrate', className: 'Bard', role: 'Support', mastery: 20, importance: 90 }],
  enemies: { bosses: [{ id: 'enemy-1', name: 'Later', creatureKey: 'wraith', element: 'fire', rank: 3, hp: 70, priority: 5 }] },
  allies: [{ id: 'ally-1', name: 'Pickle', kind: 'familiar', artKey: 'tabby', pinnedToHeader: true }],
}) + ' Pin these.';

test.use({ welcomeSeen: false });

test('phone quickstart names and fills a blank sheet', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();

  const start = page.getByRole('region', { name: 'Start your sheet' });
  await expect(start.getByRole('button', { name: 'Start blank' })).toBeDisabled();
  await start.getByLabel('Your name or a nickname').fill('Moss');
  await start.getByRole('button', { name: 'Let my sheet interview me' }).click();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Moss"');

  const openQuick = async () => {
    await page.locator('.csm-bar button[data-tab="sheet"]').click();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByRole('button', { name: 'Start again' }).click();
    await page.getByRole('button', { name: 'Open the quickstart' }).click();
  };
  await openQuick();
  await page.reload({ waitUntil: 'load' });
  const quick = page.getByRole('region', { name: 'Quickstart' });
  await quick.getByRole('button', { name: 'Use another AI app' }).click();
  await expect(quick).toContainText('company behind that AI app');
  await expectHealthyLayout(page);
  await quick.getByLabel('Paste your finished sheet').fill('Question 3 of 10');
  await quick.getByRole('button', { name: 'Fill in my sheet' }).click();
  await expect(quick.getByRole('alert')).toContainText('whole code block');

  await quick.getByLabel('Paste your finished sheet').fill(REPLY);
  await quick.getByRole('button', { name: 'Fill in my sheet' }).click();
  await expect(quick).toHaveCount(0);
  // The folio tiles show the first skill and enemy instead of their empty prompts.
  await expect(page.locator('.csf-page')).not.toContainText('Add your first skill');
  await expect(page.locator('.csf-page')).not.toContainText('Name your first enemy');
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Bramble"');
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('.csf-page')).not.toContainText('Add your first skill');

  // Reopen from Settings on another tab: the filled sheet stays until a replacement is confirmed.
  await openQuick();
  await expect(quick).toBeVisible();
  await expect(page.locator('.csf-page')).not.toContainText('Add your first skill');
  page.once('dialog', (d) => void d.dismiss());
  await quick.getByLabel('Or import a sheet file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"name":"Fern"}') });
  await expect(quick).toBeVisible();
  expect(await savedSheetJson(page)).toContain('"name":"Bramble"');
  await quick.getByRole('button', { name: 'Not now' }).click();
  await expect(quick).toHaveCount(0);
});

test('phone welcome can start blank or import a file, and shows once', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByLabel('Or import a sheet file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
  await expect(start.getByRole('alert')).toContainText('not a Character Sheet export');
  await start.getByLabel('Your name or a nickname').fill('Moss');
  await start.getByRole('button', { name: 'Start blank' }).click();
  await expect(start).toHaveCount(0);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Moss"');
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('.csm-bar')).toBeVisible();
  await expect(start).toHaveCount(0);
});

test('phone keeps every chat message after Clear and a restart, until deleted', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  page.on('dialog', (d) => void d.accept());
  const openPast = async () => {
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    await page.getByRole('button', { name: 'Past chats' }).click();
    return page.getByRole('region', { name: 'Past chats' });
  };
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Start my own sheet' }).click();
  let past = await openPast();
  await past.getByLabel('Add a chat from another AI app').fill('Me: hello\nSheet: hello, Moss');
  await past.getByRole('button', { name: 'Keep this chat' }).click();
  await expect(past.locator('.cs-saved-chat')).toHaveCount(1);
  const box = page.locator('.cs-journal form textarea, .cs-journal form input[type="text"]').first();
  await box.fill('add quest water the mint');
  await box.press('Enter');
  await expect(page.locator('.cs-journal')).toContainText('water the mint');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();

  await page.reload({ waitUntil: 'load' });
  past = await openPast();
  await expect(past.locator('.cs-saved-chat')).toHaveCount(2);
  await past.getByRole('button', { name: /add quest water the mint/ }).click();
  await expect(past.locator('.cs-saved-chat-line').first()).toContainText('You');
  expect(await past.locator('.cs-saved-chat-line').count()).toBeGreaterThan(1);
  await past.getByRole('button', { name: 'Delete this chat' }).click();
  await expect(past.locator('.cs-saved-chat')).toHaveCount(1);
  await past.locator('.cs-saved-chat').click();
  await expect(past.locator('.cs-saved-chat-line')).toContainText('hello, Moss');
});

test.describe('own Gemini key', () => {
  const MODELS = { models: ['gemini-3.6-flash', 'gemini-3.5-flash-lite'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) };
  // The faked bad key (400), retired model (404) and used-up allowance (429) are logged by the browser itself.
  test.use({ ignoreConsoleErrors: [/Failed to load resource.*status of (?:400|404|429)/] });

  test('phone sheet sets up a key, interviews, keeps its place at a limit and asks before changing', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    const sent: { store?: boolean; contents: unknown }[] = [];
    let limited = false;
    let depth = 'unchanged';
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const good = req.headers()['x-goog-api-key'] === 'made-up-key';
        return route.fulfill({ status: good ? 200 : 400, json: good ? MODELS : { error: { message: 'API key not valid.' } } });
      }
      sent.push(req.postDataJSON());
      if (limited) return route.fulfill({ status: 429, json: { error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } } });
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({
        reply: 'Bard sounds right. Shall I add it?', options: ['Yes'], style: '', depth, interviewDone: false,
        changes: [{ kind: 'skill', class: 'Bard', name: 'Telling stories', pin: true }], remember: ['Loves sea swimming'],
      }) }] } }] } });
    });
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    const start = page.getByRole('region', { name: 'Start your sheet' });
    await start.getByLabel('Your name or a nickname').fill('Moss');
    await start.getByRole('button', { name: 'Let my sheet interview me' }).click();

    const chat = page.getByRole('dialog', { name: 'Chat' });
    await expect(chat.getByRole('button', { name: 'Free key' })).toHaveAttribute('aria-pressed', 'true');
    await expect(chat).toContainText('go to Google');
    await expectHealthyLayout(page);
    await chat.getByLabel('Paste your key').fill('wrong');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();
    await expect(chat.getByRole('alert')).toContainText('did not accept that key');
    await chat.getByLabel('Paste your key').fill(' made-up-key ');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();

    await chat.getByRole('button', { name: 'Coach', exact: true }).click();
    await expect(chat).toContainText('Bard sounds right');
    await expect(chat).toContainText('Pin Telling stories');
    expect(await savedSheetJson(page)).not.toContain('Telling stories');
    await chat.getByRole('button', { name: 'Put on my sheet' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Telling stories');
    await chat.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('Telling stories');
    await chat.getByRole('button', { name: 'Put on my sheet' }).click();
    await expectHealthyLayout(page);

    limited = true;
    await chat.getByLabel('Chat message').fill('I also like maps');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('alert')).toContainText('for today');
    const asked = sent.length;
    await chat.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => sent.length).toBeGreaterThan(asked);
    await expect(chat.locator('.cs-journal-msg.is-user')).toHaveCount(2);
    await page.reload({ waitUntil: 'load' });
    limited = false;
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    await expect(chat).toContainText('I also like maps');
    await expect(chat.getByRole('button', { name: 'On your sheet' })).toBeVisible();
    await chat.getByRole('button', { name: 'Carry on' }).click();
    await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(3);
    expect(sent.every((b) => b.store === false)).toBe(true);
    expect(JSON.stringify(sent[sent.length - 1])).toContain('A coach');
    expect(JSON.stringify(sent[sent.length - 1])).toContain('SOME DEPTH.');
    depth = 'light';
    for (const [words, answers] of [['Keep it lighter please', 4], ['Tea', 5]] as const) {
      await chat.getByLabel('Chat message').fill(words);
      await chat.getByRole('button', { name: 'Send' }).click();
      await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(answers);
    }
    // Asked for once, it holds from the next question on, and the big interview questions are gone.
    expect(JSON.stringify(sent[sent.length - 1])).toContain('LIGHT. Ask only small');
    expect(JSON.stringify(sent[sent.length - 1])).not.toContain('different in a few months');
    expect(JSON.stringify(sent)).not.toContain('made-up-key');

    await chat.getByRole('button', { name: 'About us' }).click();
    await expect(chat.getByLabel('In your words')).toHaveValue(/A coach/);
    await expect(chat.getByLabel('Something I know')).toHaveValue('Loves sea swimming');
    await expectHealthyLayout(page);
    await chat.getByRole('button', { name: 'Forget', exact: true }).click();
    await expect(chat.getByLabel('Something I know')).toHaveCount(0);
  });

  test('phone sheet picks up a key saved by an older build and survives a retired model', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    await page.route('https://generativelanguage.googleapis.com/**', (route) => {
      const url = route.request().url();
      if (route.request().method() === 'GET') return route.fulfill({ json: MODELS });
      if (url.includes('gemini-3.5-flash-lite:')) return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: '{"reply":"Good to meet you."}' }] } }] } });
    });
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Start my own sheet' }).click();
    // The record build 13 leaves behind: a key and backend in settings, and no chat notes.
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('character_sheet_v2');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ provider: 'byo-gemini', chatBackend: 'byo-gemini', geminiKey: 'older-key' }, 'settings');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    }));
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    const chat = page.getByRole('dialog', { name: 'Chat' });
    await expect(chat.getByLabel('Paste your key')).toHaveCount(0);
    await chat.getByRole('button', { name: 'Playful' }).click();
    await expect(chat).toContainText('Good to meet you.');
  });
});
