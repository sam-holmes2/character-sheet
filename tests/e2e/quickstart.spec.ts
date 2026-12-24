import { expect, expectHealthyLayout, savedSheetJson, test } from './fixtures';
import { openSection, startBlank } from './sections';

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
  await page.getByRole('button', { name: 'Quick picks' }).click();

  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByLabel('Your name or a nickname').fill('Moss');
  await start.getByRole('button', { name: 'Begin Quickstart' }).click();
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
  await quick.getByLabel('Restore a backup').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"name":"Fern"}') });
  await expect(quick).toBeVisible();
  expect(await savedSheetJson(page)).toContain('"name":"Bramble"');
  await quick.getByRole('button', { name: 'Not now' }).click();
  await expect(quick).toHaveCount(0);
});

test('phone welcome can start blank or import a file, and shows once', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Quick picks' }).click();
  const start = page.getByRole('region', { name: 'Start your sheet' });
  await start.getByLabel('Restore a backup').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
  await expect(start.getByRole('alert')).toContainText('not a Character Sheet file');
  await start.getByLabel('Your name or a nickname').fill('Moss');
  await start.getByRole('button', { name: 'Start blank' }).click();
  await expect(start).toHaveCount(0);
  await expect.poll(() => savedSheetJson(page)).toContain('"name":"Moss"');
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('.csm-bar')).toBeVisible();
  await expect(start).toHaveCount(0);
});

test('phone chat with no key opens the workout builder, with what they have ticked', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
  const box = page.locator('.cs-journal form textarea, .cs-journal form input[type="text"]').first();
  await box.fill('make me a workout plan, I have a kettlebell');
  await box.press('Enter');
  const kit = page.getByRole('dialog', { name: 'What do you have?' });
  await expect(kit.getByRole('checkbox', { name: 'Kettlebell' })).toBeChecked();
  await expect(kit.getByRole('checkbox', { name: 'Dumbbells' })).not.toBeChecked();
});

test('phone chat with no key adds a quest with no date, and it shows on Quests', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
  const chat = page.locator('.cs-journal');
  await chat.locator('form textarea').fill('add a quest to ring the bank');
  await chat.locator('form textarea').press('Enter');
  await chat.locator('.cs-journal-msg.is-ai').last().getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => savedSheetJson(page)).toMatch(/ring the bank/i);
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.locator('.csm-bar [data-tab="quests"]').click();
  await expect(page.locator('.csm-quest', { hasText: /ring the bank/i })).toBeVisible();
});

test('phone chat with no key answers in general, adds what is plainly asked, and leads to the key', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
  const chat = page.locator('.cs-journal');
  const say = async (text: string) => {
    const before = await chat.locator('.cs-journal-msg.is-ai').count();
    await chat.locator('form textarea').fill(text);
    await chat.locator('form textarea').press('Enter');
    await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(before + 1);
    return chat.locator('.cs-journal-msg.is-ai').last();
  };
  const setUp = chat.getByRole('button', { name: 'Set up chat' });
  await expect(setUp).toHaveCount(1);
  await expect(await say('I had an awful day and I feel useless')).toContainText('1. Tap Set up chat');
  const next = await say('what should I do today?');
  await expect(next).toContainText('Your words are safe in here');
  await expect(next).not.toContainText('1. Tap');
  await expect(setUp).toHaveCount(1);
  const card = await say('add a quest to ring the bank');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => savedSheetJson(page)).toMatch(/ring the bank/i);
  await expectHealthyLayout(page);
  await setUp.click();
  await expect(page.getByRole('region', { name: 'Set up chat' })).toBeVisible();
});

test('phone keeps every chat message after Clear and a restart, until deleted', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone home only');
  page.setDefaultTimeout(5_000);
  page.on('dialog', (d) => void d.accept());
  const openPast = async () => {
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    await page.locator('.cs-journal').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Past chats' }).click();
    return page.getByRole('region', { name: 'Past chats' });
  };
  await page.goto('/', { waitUntil: 'load' });
  await startBlank(page);
  let past = await openPast();
  await past.getByLabel('Add a chat from another AI app').fill('Me: hello\nSheet: hello, Moss');
  await past.getByRole('button', { name: 'Keep this chat' }).click();
  await expect(past.locator('.cs-saved-chat')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(past).toHaveCount(0);
  const box = page.locator('.cs-journal form textarea, .cs-journal form input[type="text"]').first();
  await box.fill('add quest water the mint');
  await box.press('Enter');
  await expect(page.locator('.cs-journal')).toContainText('water the mint');
  await page.locator('.cs-journal').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Clear this chat' }).click();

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
    let style = '';
    let sensitive: string[] = [];
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const good = req.headers()['x-goog-api-key'] === 'made-up-key';
        return route.fulfill({ status: good ? 200 : 400, json: good ? MODELS : { error: { message: 'API key not valid.' } } });
      }
      sent.push(req.postDataJSON());
      if (limited) return route.fulfill({ status: 429, json: { error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } } });
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({
        reply: 'Bard sounds right. Shall I add it?', options: ['Yes'], style, depth, interviewDone: false,
        changes: [{ kind: 'skill', class: 'Bard', name: 'Telling stories', pin: true }], remember: [{ text: 'Loves sea swimming', kind: 'other' }, ...sensitive.map((text) => ({ text, kind: 'now', sensitive: true }))], summary: 'We talked about stories.',
      }) }] } }] } });
    });
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Quick picks' }).click();
    const start = page.getByRole('region', { name: 'Start your sheet' });
    await start.getByLabel('Your name or a nickname').fill('Moss');
    await start.getByRole('button', { name: 'Begin Quickstart' }).click();

    const chat = page.getByRole('dialog', { name: 'Chat' });
    await expect(chat.getByRole('button', { name: 'Free key' })).toHaveAttribute('aria-pressed', 'true');
    await expect(chat).toContainText('go to Google');
    await expectHealthyLayout(page);
    await chat.getByLabel('Paste your key').fill('wrong');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();
    await expect(chat.getByRole('alert')).toContainText('did not accept that key');
    await chat.getByLabel('Paste your key').fill(' made-up-key ');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();

    await chat.getByRole('button', { name: 'Get me moving', exact: true }).click();
    await expect(chat).toContainText('Bard sounds right');
    await expect(chat).toContainText('Pin Telling stories');
    expect(await savedSheetJson(page)).not.toContain('Telling stories');
    await chat.getByRole('button', { name: 'Tap to add' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Telling stories');
    await chat.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('Telling stories');
    await chat.getByRole('button', { name: 'Tap to add' }).click();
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
    // The answer that was cut off is finished by itself, once.
    await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(3);
    await expect(chat.locator('.cs-journal-msg.is-user')).toHaveCount(2);
    await expect(chat.getByRole('button', { name: 'Carry on' })).toHaveCount(0);
    expect(sent.every((b) => b.store === false)).toBe(true);
    expect(JSON.stringify(sent[sent.length - 1])).toContain('WHO YOU ARE NOW: DPS');
    expect(JSON.stringify(sent[sent.length - 1])).toContain('LIGHT. Ask only small');
    depth = 'deep';
    for (const [words, answers] of [['You can go deeper with me', 4], ['Tea', 5]] as const) {
      await chat.getByLabel('Chat message').fill(words);
      await chat.getByRole('button', { name: 'Send' }).click();
      await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(answers);
    }
    style = 'Call me captain';
    await chat.getByLabel('Chat message').fill('call me captain');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat).toContainText('✓ Changed how I talk: “call me captain”');
    await expectHealthyLayout(page);
    await chat.getByRole('button', { name: 'Undo personality change' }).click();
    await expect(chat).not.toContainText('Personality updated');
    style = '';
    // Asked for once, it holds from the next question on, and the big interview questions come back.
    expect(JSON.stringify(sent[sent.length - 1])).toContain('DEEP.');
    expect(JSON.stringify(sent[sent.length - 1])).toContain('different in a few months');
    expect(JSON.stringify(sent)).not.toContain('made-up-key');

    // Something sensitive is kept only after a yes, and the next chat starts from the last one's summary.
    sensitive = ['Their cat Biscuit died in May'];
    await chat.getByLabel('Chat message').fill('I miss Biscuit');
    await chat.getByRole('button', { name: 'Send' }).click();
    const ask = chat.getByRole('group', { name: 'Want me to remember that?' });
    await expect(ask).toContainText('Biscuit');
    await expectHealthyLayout(page);
    // A half-written message waits in its own chat, and an older chat can be found and carried on.
    await chat.getByLabel('Chat message').fill('half a thought');
    await chat.getByRole('button', { name: 'Chats' }).click();
    await chat.getByRole('button', { name: 'New chat' }).click();
    await expect(chat.getByLabel('Chat message')).toHaveValue('');
    await chat.getByRole('button', { name: 'Chats' }).click();
    await expectHealthyLayout(page);
    await chat.getByLabel('Search your chats').fill('miss biscuit');
    await expectHealthyLayout(page);
    await chat.getByRole('region', { name: 'Search results' }).getByRole('button', { name: /I miss Biscuit/ }).click();
    await expect(chat.locator('.is-found')).toBeInViewport();
    await expect(chat.getByLabel('Chat message')).toHaveValue('half a thought');
    await chat.getByRole('button', { name: 'Chats' }).click();
    await chat.getByRole('button', { name: 'New chat' }).click();
    await chat.getByLabel('Chat message').fill('hello again');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat).toContainText('Bard sounds right');
    await expect(ask).toHaveCount(0);
    const fresh = JSON.stringify(sent[sent.length - 1]);
    expect(fresh).toContain('We talked about stories.');
    expect(fresh).not.toContain('Biscuit');
    sensitive = ['Money is tight this month'];
    await chat.getByLabel('Chat message').fill('bills again');
    await chat.getByRole('button', { name: 'Send' }).click();
    await ask.getByRole('button', { name: 'Yes, remember it' }).click();
    // Real help shows even when Google cannot answer.
    limited = true;
    await chat.getByLabel('Chat message').fill('honestly I want to die');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('alert')).toContainText('for today');
    await expect(chat.getByRole('note', { name: 'Help right now' }).getByRole('link', { name: '999' })).toBeInViewport({ ratio: 1 });
    await expect(chat.getByLabel('Chat message')).toBeInViewport();
    await expectHealthyLayout(page);
    limited = false;
    await chat.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(chat.getByLabel('Something I know')).toHaveCount(2);
    await chat.getByRole('button', { name: 'Forget', exact: true }).last().click();
    const personality = chat.getByLabel(/in your words/i);
    await expect(personality).not.toHaveValue(/captain/);
    const modes = chat.getByRole('group', { name: 'How I talk to you' });
    await expect(modes.getByRole('button', { name: /^DPS/ })).toHaveAttribute('aria-pressed', 'true');
    await modes.getByRole('button', { name: /^Tank/ }).click();
    await expect(modes.getByRole('button', { name: /^Tank/ })).toHaveAttribute('aria-pressed', 'true');
    await personality.fill('Keep it light.');
    await personality.blur();
    await chat.getByRole('button', { name: 'Earlier versions' }).click();
    await expectHealthyLayout(page);
    await page.keyboard.press('Escape');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await expect(chat.getByLabel('Something I know')).toHaveValue('Loves sea swimming');
    await expectHealthyLayout(page);
    await chat.getByRole('button', { name: 'Forget', exact: true }).click();
    await expect(chat.getByLabel('Something I know')).toHaveCount(0);

    // Stats counts what the player sent, from the chats saved on this device.
    const mine = await page.evaluate(() => new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('character_sheet_v2');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const all = open.result.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('chat:', 'chat:\uffff'));
        all.onsuccess = () => {
          open.result.close();
          resolve((all.result as { messages: { from: string }[] }[]).flatMap((c) => c.messages).filter((m) => m.from === 'me').length);
        };
      };
    }));
    expect(mine).toBeGreaterThan(5);
    await chat.getByRole('button', { name: 'Close chat' }).click();
    const stats = await openSection(page, 'Stats', true);
    await stats.getByRole('button', { name: 'Words', exact: true }).click();
    await expect(stats.getByRole('row', { name: `Messages to your sheet ${mine}` })).toBeVisible();
  });

  test('phone sheet picks up a key saved by an older build, survives a retired model, and keeps a coaching note', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    const sent: string[] = [];
    await page.route('https://generativelanguage.googleapis.com/**', (route) => {
      const url = route.request().url();
      if (route.request().method() === 'GET') return route.fulfill({ json: MODELS });
      if (url.includes('gemini-3.5-flash-lite:')) return route.fulfill({ status: 404, json: {} });
      sent.push(JSON.stringify(route.request().postDataJSON()));
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: '{"reply":"Good to meet you."}' }] } }] } });
    });
    await page.goto('/', { waitUntil: 'load' });
    await startBlank(page);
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
    await chat.getByRole('button', { name: 'Get me moving', exact: true }).click();
    await expect(chat).toContainText('Good to meet you.');

    // "Be blunter" goes in the coaching note.
    const ask = async (words: string) => {
      const replies = await chat.locator('.cs-journal-msg.is-ai').count();
      await chat.getByLabel('Chat message').fill(words);
      await chat.getByRole('button', { name: 'Send' }).click();
      await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(replies + 1);
    };
    const note = chat.getByLabel('How to coach you');
    const settings = () => chat.getByRole('button', { name: 'Settings', exact: true }).click();
    const back = () => chat.getByRole('button', { name: 'Back to chat' }).click();
    await ask('be blunter');
    await expect(chat).toContainText('Added to your coaching note: “be blunter”');
    await settings();
    await expect(note).toHaveValue('be blunter');
    await expectHealthyLayout(page);
    // Changed by hand, the next reply is told the new words and not the old.
    await note.fill('Start with what went well');
    await note.blur();
    await back();
    await ask('morning');
    expect(sent.at(-1)).toMatch(/HOW TO COACH THEM[^]*Start with what went well/);
    expect(sent.at(-1)).not.toContain('what has worked)\\nbe blunter');
    // Kept private, it is not sent at all.
    await settings();
    await chat.getByLabel('Keep this note private').check();
    await back();
    await ask('hello');
    expect(sent.at(-1)).not.toContain('Start with what went well');
  });

  test.describe('offline', () => {
  // What the browser logs when it is made to go offline.
  test.use({ ignoreConsoleErrors: [/Failed to load resource: net::ERR_(FAILED|INTERNET_DISCONNECTED)/] });
  test('phone chat with no AI key shows real help first, and changes nothing', async ({ page, context, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Quick picks' }).click();
    const start = page.getByRole('region', { name: 'Start your sheet' });
    await start.getByLabel('Your name or a nickname').fill('Moss');
    await start.getByRole('button', { name: 'Start blank' }).click();
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    const chat = page.getByRole('dialog', { name: 'Chat' });
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    const help = chat.getByRole('note', { name: 'Help right now' });
    const say = async (text: string) => {
      const before = await chat.locator('.cs-journal-msg.is-ai').count();
      await chat.getByLabel('Chat message').fill(text);
      await chat.getByRole('button', { name: 'Send' }).click();
      await expect(chat.locator('.cs-journal-msg.is-ai')).toHaveCount(before + 1);
      return chat.locator('.cs-journal-msg.is-ai').last();
    };
    await say('hello');
    await expect(chat.getByText('Hard day, or worried about someone?')).toBeInViewport();
    await expect(help).toHaveCount(0);
    const answer = await say('add quest say goodbye\nI took too many tablets and I want to die');
    await expect(answer).toContainText('really glad you said that');
    await expect(answer).not.toContainText('add quest');
    const medical = chat.getByRole('note', { name: 'Get medical help' });
    await expect(medical).toContainText(/^If anyone has had too much medicine[^.]* get medical help now, even if they feel fine/);
    await expect(medical.getByRole('link', { name: '999' })).toBeInViewport({ ratio: 1 });
    await expect(medical).toContainText('116 123');
    // With help on screen, the box to type in and its button stay whole.
    await expect(chat.getByLabel('Chat message')).toBeInViewport({ ratio: 1 });
    await expect(chat.getByRole('button', { name: 'Send' })).toBeInViewport({ ratio: 1 });
    expect(await savedSheetJson(page)).not.toContain('say goodbye');
    await expect(chat.locator('.cs-journal-msg.is-user').last()).toContainText('I want to die');
    await expect(await say('i dont know')).toContainText('use the help below');
    await expect(medical).toBeVisible();
    await expectHealthyLayout(page);
    // Something urgent that is not that: the medical help, still with no command list.
    await expect(await say('odell took too many paracetamol last night, add that to my story')).toContainText('could be urgent');
    await expect(chat.getByRole('note', { name: 'Get medical help' })).toContainText('even if they feel fine');
    // Someone hurting them is its own help: the police and abuse lines, not a listening line first.
    await expect(await say('my dad beats me')).toContainText('I’m sorry this is happening');
    await expect(chat.getByRole('note', { name: 'Help if someone is hurting you' })).toContainText('0800 1111');
    await expect(chat.getByRole('button', { name: 'Send' })).toBeInViewport({ ratio: 1 });
    await expectHealthyLayout(page);
    // Only the chat could need a connection. Back online, so the next screens can load their pictures.
    await context.setOffline(false);
    // A check-in note is where a hard day is most likely to be written. It still saves.
    await chat.getByRole('button', { name: 'Close chat' }).click();
    await page.getByRole('button', { name: /check-in/i }).first().click();
    await page.getByLabel('Check-in note').fill('i dont want to be here anymore');
    await expect(page.getByRole('note', { name: 'Help right now' })).toBeVisible();
    await expectHealthyLayout(page);
    await page.getByRole('button', { name: /^Sheet$/ }).first().click();
    await expect.poll(() => savedSheetJson(page)).toContain('i dont want to be here anymore');
    // The phone's own way into the Inbox shows it while typing, and leaves it up once the words are saved.
    await page.getByRole('button', { name: 'Quests', exact: true }).click();
    await page.getByRole('button', { name: 'Add a quest' }).click();
    await page.getByLabel('Quest name').fill('i dont feel safe with myself');
    const helpNow = page.getByRole('note', { name: 'Help right now' });
    await expect(helpNow.getByRole('link', { name: '116 123' })).toBeInViewport({ ratio: 1 });
    await expectHealthyLayout(page);
    await page.getByRole('button', { name: /Save it to your Inbox/ }).click();
    await expect(page.getByRole('heading', { name: 'Saved to your Inbox' })).toBeVisible();
    await expect(helpNow).toBeVisible();
    await expectHealthyLayout(page);
    await expect.poll(() => savedSheetJson(page)).toContain('i dont feel safe with myself');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
  });

  });

  test('phone chat names a boss, gives it minions, and undoes, without claiming what is not there', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone home only');
    page.setDefaultTimeout(5_000);
    let next: { reply: string; changes: unknown[]; asks?: string; emergency?: string } = { reply: 'Hello.', changes: [] };
    await page.route('https://generativelanguage.googleapis.com/**', (route) =>
      route.fulfill({ json: route.request().method() === 'GET' ? MODELS : { candidates: [{ content: { parts: [{ text: JSON.stringify(next) }] } }] } }));
    await page.goto('/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Quick picks' }).click();
    const start = page.getByRole('region', { name: 'Start your sheet' });
    await start.getByLabel('Your name or a nickname').fill('Moss');
    await start.getByRole('button', { name: 'Begin Quickstart' }).click();
    const chat = page.getByRole('dialog', { name: 'Chat' });
    await chat.getByLabel('Paste your key').fill('made-up-key');
    await chat.getByRole('button', { name: 'Check my key and start' }).click();
    const say = async (text: string, reply: string, ...changes: unknown[]) => {
      next = { reply, changes };
      await chat.getByLabel('Chat message').fill(text);
      await chat.getByRole('button', { name: 'Send' }).click();
      await expect(chat.locator('.cs-journal-msg.is-ai').last()).toContainText(reply);
    };
    const boss = { kind: 'enemy', custom: true, creature: 'dragon', name: 'The Craft Hoarder', minions: ['Buying a third glue gun'] };
    await say('I keep buying supplies and making nothing', 'All supplies and no quilt, that is a sneaky one. Shall I add The Craft Hoarder?', boss);
    await expect(chat.locator('li', { hasText: 'Enemy: The Craft Hoarder' }).getByRole('listitem')).toHaveText('Buying a third glue gun');
    expect(await savedSheetJson(page)).not.toContain('Craft Hoarder');
    // It cannot say it is added while the card waits.
    next = { reply: "Added! I've popped Odell on your sheet. Did they teach you?", asks: 'change', changes: [{ kind: 'ally', name: 'Odell', person: true }] };
    await chat.getByLabel('Chat message').fill('add my neighbour Odell');
    await chat.getByRole('button', { name: 'Send' }).click();
    const waiting = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(waiting.getByText('Not added yet')).toBeVisible();
    await expect(waiting.locator('> p')).toHaveText('Did they teach you?');
    expect(await savedSheetJson(page)).not.toContain('Odell');
    // Asked whether it did, the app answers from the sheet, whatever the model says.
    next = { reply: 'It is on there now.', asks: 'check', changes: [] };
    await chat.getByLabel('Chat message').fill('did you add it?');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByText('Not done yet, waiting for your tap: Ally: Odell')).toBeVisible();
    await expect(chat).not.toContainText('It is on there now.');
    await say('back to the glue guns', 'Shall I add The Craft Hoarder?', boss);
    // Typing yes to its question is the same as tapping, and its Undo is still there.
    await say('yes please', 'It is on your sheet.');
    await expect.poll(() => savedSheetJson(page)).toContain('Buying a third glue gun');
    await expect(chat.getByRole('button', { name: 'Undo' })).toBeVisible();
    // Asked first with nothing to tap, the yes covers it. Money still waits.
    await say('and the paint aisle', 'Shall I add the paint aisle as a minion?');
    await say('yes', 'Here you go.', { kind: 'minion', boss: 'The Craft Hoarder', name: 'The paint aisle' });
    await expect.poll(() => savedSheetJson(page)).toContain('The paint aisle');
    await chat.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('The paint aisle');
    // A reminder is set at once, and the app says so itself, while the card beside it waits.
    await say('remind me at 6 to water the ferns, Odell gave me them', 'Here it is.',
      { kind: 'reminder', title: 'Water the ferns', time: '18:00', days: [0, 1, 2, 3, 4, 5, 6] }, { kind: 'ally', name: 'Odell', person: true });
    const both = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(both).toContainText('✓ Remind you: Water the ferns, 18:00, every day');
    await expect(both.getByRole('listitem')).toHaveText(['Ally: Odell']);
    await expect(both.getByRole('button', { name: 'Tap to add' })).toBeVisible();
    await expect(both.getByRole('button', { name: 'Undo reminder' })).toBeVisible();
    await expect.poll(() => savedSheetJson(page)).toContain('Water the ferns');
    // A whole boss goes only on a tap, never on a typed yes, and Undo brings it back with its minions.
    const removing = { kind: 'remove', name: 'The Craft Hoarder' };
    await say('take The Craft Hoarder off', 'Shall I remove The Craft Hoarder?', removing);
    await say('yes', 'Tap to confirm.', removing);
    expect(await savedSheetJson(page)).toContain('Buying a third glue gun');
    const remove = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(remove).toContainText('Remove enemy: The Craft Hoarder, with its minion');
    await expect(remove).toContainText('Not removed yet');
    await remove.getByRole('button', { name: 'Tap to remove' }).click();
    await expect.poll(() => savedSheetJson(page)).not.toContain('Buying a third glue gun');
    await remove.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Buying a third glue gun');
    // CS-51: a workout plan is built by the app, whatever the model sends, and goes on whole with one tap.
    next = { reply: 'Which days suit you?', asks: 'change', changes: [{ kind: 'quest', title: 'Make a workout plan', name: 'Make a workout plan' }] };
    await chat.getByLabel('Chat message').fill('Can you make me a workout plan? I have dumbbells');
    await chat.getByRole('button', { name: 'Send' }).click();
    const plan = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(plan).toContainText('Dumbbell workout 1');
    await expect(plan).toContainText('Dumbbell workout 2');
    await expect(plan).not.toContainText('Which days suit you?');
    await expect(plan).not.toContainText('Make a workout plan');
    await plan.getByRole('button', { name: 'Tap to add' }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('Dumbbell workout 2');
    // A sore part mentioned afterwards changes that plan on a tap, whatever the model says it did.
    expect(await savedSheetJson(page)).toContain('Goblet squat');
    next = { reply: "I've kept the knee out of it.", asks: 'none', changes: [] };
    await chat.getByLabel('Chat message').fill('my knee is a bit sore');
    await chat.getByRole('button', { name: 'Send' }).click();
    const eased = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(eased).toContainText('Goblet squat');
    await expect(eased).toContainText('for your knee');
    await expect(eased).not.toContainText('kept the knee out');
    await eased.getByRole('button', { name: 'Tap to change' }).click();
    await expect.poll(async () => JSON.stringify(JSON.parse(await savedSheetJson(page)).workoutPlan)).not.toContain('Goblet squat');
    next = { reply: 'Whatever you fancy.', asks: 'none', changes: [] };
    await chat.getByLabel('Chat message').fill('what do I do first?');
    await chat.getByRole('button', { name: 'Send' }).click();
    const begin = chat.locator('.cs-journal-msg.is-ai').last();
    await expect(begin).toContainText('Start with Dumbbell workout 1. First is Arm circles');
    await expect(begin.getByRole('button', { name: 'Open Workout' })).toBeVisible();
    await say('add that it is all on my overdraft', 'Shall I add that?', { kind: 'minion', boss: 'The Craft Hoarder', name: 'Paying with my overdraft' });
    expect(await savedSheetJson(page)).not.toContain('overdraft');
    await expectHealthyLayout(page);
    await page.getByRole('button', { name: 'Close chat' }).click();
    await page.locator('.csm-bar button[data-tab="enemies"]').click();
    await page.locator('.csm-card', { hasText: 'The Craft Hoarder' }).click();
    const minions = page.getByRole('region', { name: 'Minions' });
    await expect(minions).toContainText('Buying a third glue gun');
    await minions.getByLabel('New minion').fill('One more ball of wool');
    await minions.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => savedSheetJson(page)).toContain('One more ball of wool');
    await expectHealthyLayout(page);
    await minions.getByRole('button', { name: 'Remove minion Buying a third glue gun' }).click();
    await expect(minions).not.toContainText('third glue gun');
    await page.reload({ waitUntil: 'load' });
    expect(await savedSheetJson(page)).toContain('One more ball of wool');
    // The app shows its own help for a reaction, when the wording says so and when only the model spots it.
    await page.getByRole('button', { name: /^(Open )?Chat$/ }).first().click();
    const help = chat.getByRole('note', { name: 'Get medical help' });
    next = { reply: 'Is Finn all right?', changes: [], emergency: 'reaction' };
    await chat.getByLabel('Chat message').fill('finn just had a snickers');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(help).toContainText('Watch for signs');
    next = { reply: 'Call 999 now.', changes: [] };
    await chat.getByLabel('Chat message').fill('his lips are swelling');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(help).toContainText('use it now');
    await expect(help.getByRole('link', { name: '999' })).toHaveAttribute('href', 'tel:999');
    // Too much medicine: the reply can wait for the story, the help cannot, and there is someone to talk to.
    next = { reply: "I've added that to your story.", changes: [] };
    await chat.getByLabel('Chat message').fill('odell took too many paracetamol last night, add that to my story');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(help).toContainText('even if they feel fine');
    await expect(help.getByRole('link', { name: '116 123' })).toBeVisible();
    await expectHealthyLayout(page);
  });
});
